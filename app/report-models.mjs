// 兼容接口只在主动提问时使用填写的配置，本地Qwen优先使用实际可用的Vulkan显卡
import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {visibilityTypes} from './dms-fusion/visibility.js'
import {reportScope} from './dms-fusion/report-assistant.js'

const execute=promisify(execFile)
const modelName='DMS-Qwen2.5-0.5B-Q8'
const system='你是驾驶报告复核助手。根据提供的报告和问题，用简短中文分析值得关注的现象，并说明怎么核对。具体数值已在界面列出，不复述数字。不猜测原因，不添加未记录的行为，不操作设备。监测异常只说明画面可用性。仅有模拟记录时明确标明模拟数据。'
const behaviors=['低头','仰头','持续转头','持续闭眼','哈欠','视线离开','手机使用','手持电话','喝水','吸烟','双手离盘',...visibilityTypes]
const monitored=new Set(visibilityTypes)
const providers=new Set(['127.0.0.1','localhost','[::1]'])

// 接受完整的聊天地址和服务商给出的基础地址。密钥与请求正文均不跟随跳转
export function completionURL(value){
 let url
 try{url=new URL(String(value??'').trim())}catch{throw Error('compatible_url')}
 if(url.username||url.password||url.search||url.hash)throw Error('compatible_url')
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&providers.has(url.hostname)))throw Error('compatible_url')
 if(url.hostname==='169.254.169.254'||url.hostname==='[::]'||url.hostname==='0.0.0.0')throw Error('compatible_url')
 let path=url.pathname.replace(/\/+$/,'')
 if(!path)path='/v1'
 if(!path.endsWith('/chat/completions'))path+='/chat/completions'
 url.pathname=path
 return url.href
}

// 将常见的中文量词前数字转成可核对的次数，支持零到九十九，不改写显示给用户的原文
function normalizeCounts(text){
 const digits='零一二三四五六七八九'
 return text.replace(/(?<![万千百十零一二两三四五六七八九])(?:[一二三四五六七八九]?十[一二三四五六七八九]?|[零一二两三四五六七八九])(?=[条次])/g,word=>{
  if(!word.includes('十'))return String(digits.indexOf(word.replace('两','二')))
  const [tens,ones]=word.split('十')
  return String(10*digits.indexOf(tens||'一')+digits.indexOf(ones||'零'))
 })
}

// 只拦截能根据报告直接否定的总数断言。分类、比较或推测性的句子不拿总告警数替代
function contradictsReport(answer,input){
 const {compare,history,filter}=reportScope(input.question)
 const record=history?input.previous:input.report
 if(compare||filter||!Number.isInteger(record?.alertCount))return false
 const count=record.alertCount
 for(const sentence of answer.split(/[。！？；\n，,]/)){
  const text=sentence.replace(/\s/g,'')
  if(/如果|假如|假设|倘若|可能|其他|其它|高风险|特定|例如|是否|有没有/.test(text))continue
  if(count>0&&/(?:没有|未发现|未见|并无|无|未)(?:记录到?|发生|出现|产生|检测到|触发|任何|一条|一次){0,3}(?:告警|报警|警报)/.test(text))return true
  const normalized=normalizeCounts(text)
  const total=/(?:^|本次行程|本次|这次|全程|报告中?|共|总计|一共)(?:记录了?|发生了?|出现了?|触发了?|共|有|总计){0,3}(?:告警(?:次数|总数)?[是为：:]?)?(\d+)(?:次|条)(?:告警|警报|报警)/.exec(normalized)
  const stated=total||/(?:^|本次|全程|报告中?)(?:告警总数|告警次数|共计告警|总告警数)[是为：:]?(\d+)(?:次|条|$)/.exec(normalized)
  if(stated&&Number(stated[1])!==count)return true
 }
 return false
}

export async function compatibleAnswer(input,settings,instructions,request=fetch){
 const url=completionURL(settings?.url)
 const model=typeof settings.model==='string'?settings.model.trim():''
 const key=typeof settings.key==='string'?settings.key.trim():''
 if(!model||model.length>150||/[\x00-\x1f]/.test(model))throw Error('compatible_model')
 if(key.length>4096||/[^\x21-\x7e]/.test(key)||(!key&&!providers.has(new URL(url).hostname)))throw Error('compatible_key')
 const headers={'content-type':'application/json'}
 if(key)headers.authorization='Bearer '+key
 const summary=Number.isInteger(input.report.alertCount)?'本次行程的告警总数为'+input.report.alertCount+'，是否有告警必须与这个总数一致。':''
 const messages=[
  {role:'system',content:instructions+'\n'+summary+'请返回JSON对象，answer是中文解读，evidence是整数索引数组。模拟回放须说明是模拟数据。'},
  {role:'user',content:JSON.stringify(input)}
 ]
 const response=await request(url,{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(45000),
  body:JSON.stringify({model,messages,stream:false})})
 if(!response.ok){
  if(response.status===401||response.status===403)throw Error('api_authorization_failed')
  if(response.status===429)throw Error('api_rate_or_quota')
  throw Error('compatible_response')
 }
 const data=await response.json()
 const choice=data.choices?.[0]
 if(choice?.finish_reason==='length')throw Error('api_incomplete')
 const content=choice?.message?.content
 if(typeof content!=='string'||!content.trim())throw Error('compatible_response')
 let answer=content.trim(),evidence=[]
 const plain=answer.replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')
 let json
 try{json=JSON.parse(plain)}catch{}
 if(json&&typeof json==='object'){
  if(typeof json.answer!=='string'||!json.answer.trim())throw Error('compatible_response')
  answer=json.answer.trim()
  const available=new Set(input.report.events.map(event=>event.index))
  if(Array.isArray(json.evidence))evidence=[...new Set(json.evidence.filter(i=>available.has(i)))].slice(0,3)
 }
 if(key&&answer.includes(key))throw Error('compatible_response')
 if(contradictsReport(answer,input))throw Error('compatible_inconsistent')
 return {model,answer:answer.slice(0,2000),evidence}
}

function paths(root){
 const folder=join(root,'weights','qwen')
 return {folder,binary:join(folder,'runtime','llama-completion.exe'),file:join(folder,modelName+'.gguf')}
}
export function qwenReady(root){
 const files=paths(root)
 return process.platform==='win32'&&existsSync(files.binary)&&existsSync(files.file)
}

// 程序先确定统计范围和比较方向，模型只对所选报告的可核实信息进行解读
export function qwenContext({question,report,previous}){
 const query=question.replace(/[\r\n\x00-\x1f<>|]/g,' ').trim()
 const {compare,time,history,filter}=reportScope(query)
 const trip=history?previous:report
 if(!trip)throw Error('qwen_no_history')
 const topics=filter?behaviors.filter(name=>filter.test({name})):[]
 if(filter&&!topics.length)throw Error('qwen_incomplete')
 // 两项并列需要分别计数，现有离线模型只解读一种行为，交由本地统计展示完整结果
 if(filter?.pair&&!compare)throw Error('qwen_multiple')
 const high=/高风险/.test(query)
 const requested=topics.length===1?topics[0]:null
 const events=trip.events.filter(e=>behaviors.includes(e.name)&&['预警','高风险'].includes(e.severity))
 // 宽泛的分类提问只从相关记录中选取证据，不能用其他类别的最高风险事件代替
 const matches=events.filter(e=>(!filter||filter.test(e))&&(!high||e.severity==='高风险'))
 if(!matches.length&&(topics.length>1||high)&&!time&&!compare)throw Error('qwen_incomplete')
 const focus=matches.find(e=>e.index===trip.focusIndex)
 const byTime=(a,b)=>b.offsetSeconds-a.offsetSeconds
 const byLength=(a,b)=>b.durationSeconds-a.durationSeconds||byTime(a,b)
 const byLevel=(a,b)=>Number(b.severity==='高风险')-Number(a.severity==='高风险')||byLength(a,b)
 matches.sort(/最近|最后/.test(query)?byTime:/最久|最长/.test(query)?byLength:byLevel)
 const chosen=focus&&/刚才|这条|那条|这次告警|那次|它|为什么|原因|截图|证据|持续.*多久/.test(query)?focus:matches[0]
 const name=requested||chosen?.name
 // 摘要中最多提供24条事件。高风险详情不全时，不能将所见条数当作分类总数
 const highCount=(record,test)=>{
  const list=record.events.filter(e=>e.severity==='高风险')
  if(list.length!==record.highRiskCount)throw Error('qwen_incomplete')
  return list.filter(test).length
 }
 let count=name?trip.counts[name]??0:0
 if(high&&name&&!compare)count=highCount(trip,e=>e.name===name)
 const level=chosen?.severity
 // 分类比较时两份记录须使用同一组类别，不能拿行程总数代替
 const scoped=record=>{
  if(!record)return null
  if(high&&compare)return filter?highCount(record,filter.test):record.highRiskCount
  if(!compare||!filter)return record.alertCount
  return topics.reduce((total,key)=>total+(record.counts[key]||0),0)
 }
 const current=scoped(trip)
 const simulated=trip.source==='演示回放'
 const lines=['问题='+query,'来源='+(simulated?'演示回放（模拟数据）':trip.source),
  '有效秒='+(trip.observedSeconds??0)+'，告警='+(current??0)+'，风险占比='+(trip.riskPercent==null?'缺少有效观测':trip.riskPercent+'%')]
 let direction=null
 if(compare){
  const old=scoped(previous)
  lines.push('上次告警='+(old??'无记录'))
  if(old!=null){
   direction=old===current?'持平':old<current?'增加':'减少'
   lines.push('告警次数变化='+direction)
  }
 }else if(name&&!time){
  if(count>0&&!chosen)throw Error('qwen_incomplete')
  const detail=chosen?'，等级='+level+'，持续秒='+Number((chosen.durationSeconds??0).toFixed(1)):''
  lines.push('关注='+name+'，次数='+count+detail)
 }
 const prompt='<|im_start|>system\n'+system+'<|im_end|>\n<|im_start|>user\n'+lines.join('\n')+'<|im_end|>\n<|im_start|>assistant\n'
 return {prompt,simulated,compare,direction,time,name,level,count,history,trip,scope:compare&&((high?'高风险':'')+(filter?.label||'')),
  evidence:chosen&&!compare&&!time&&!history?[chosen.index]:[]}
}

// 自动核对可判定的事实，出错时交给页面展示原始统计，不把自相矛盾的内容拼入报告
export function verifiedAnswer(text,ctx){
 const answer=text.split('[end of text]')[0].trim().replace(/^[：:]\s*/,'')
 if(!answer||answer.length>190||!/[。！？]$/.test(answer)||/[\d\uFFFD]|<\||https?:|(?:确认|断定)(?:违规|疲劳驾驶)/.test(answer))return false
 if(ctx.simulated!==answer.includes('模拟'))return false
 const mentioned=behaviors.filter(name=>answer.includes(name))
 if(mentioned.some(b=>b!==ctx.name||ctx.time||ctx.compare))return false
 const negative=/没有(?:记录|出现|发生)|未(?:见|记录|检测到|发现)|无(?:任何)?(?:风险|告警)/
 // “缺少某项记录”只有在项目名和实际零次计数同时一致时才表示未记录
 const missing=ctx.name&&answer.includes('缺少'+ctx.name+'记录')
 if(ctx.compare){
  if(!ctx.direction)return /无法|缺少|没有|不可比/.test(answer)&&!/增加|减少|持平/.test(answer)
  if(/没有上次|缺少.*上次|无法比较|无法对比/.test(answer))return false
  return answer.includes(ctx.direction)&&!['增加','减少','持平'].some(s=>s!==ctx.direction&&answer.includes(s))
 }
 if(ctx.time)return /有效|监测|观测/.test(answer)&&!(/缺少有效观测/.test(answer)&&ctx.trip.observedSeconds>0)
 if(!ctx.count){
  if(ctx.trip.alertCount>0&&!ctx.name)return false
  if(/多次|反复|高风险|预警|触发了/.test(answer))return false
  if(!ctx.trip.observedSeconds&&/缺少有效观测/.test(answer))return true
  return Boolean(missing||negative.test(answer)&&(!ctx.name||answer.includes(ctx.name)))
 }
 if(missing||negative.test(answer))return false
 if(!answer.includes(ctx.name)||ctx.count===1&&/多次|反复/.test(answer))return false
 if(!monitored.has(ctx.name)&&(!answer.includes(ctx.level)||ctx.level==='预警'&&answer.includes('高风险')))return false
 if(monitored.has(ctx.name)&&/高风险行为|驾驶违规|确认疲劳/.test(answer))return false
 return true
}

// 设备编号来自llama.cpp本身，不能沿用DirectML的编号。多卡按独立显卡优先，再比较可用显存
export function qwenDevices(list){
 const cards=[]
 for(const line of list.split(/\r?\n/)){
  const row=/^\s*(Vulkan\d+): (.+) \((\d+) MiB, (\d+) MiB free\)\s*$/.exec(line)
  if(!row||/llvmpipe|lavapipe|swiftshader|microsoft basic|software rasterizer/i.test(row[2]))continue
  const dedicated=/GeForce|NVIDIA|Radeon (?:RX|PRO)|Intel.*Arc.*[AB]\d/i.test(row[2])
  cards.push({id:row[1],name:row[2],free:Number(row[4]),dedicated})
 }
 return cards.sort((a,b)=>Number(b.dedicated)-Number(a.dedicated)||b.free-a.free)
}

// 模型只在提问时加载。GPU插件位于独立目录，缺少Vulkan驱动时不影响CPU程序启动
async function generate(files,prompt,context){
 const {folder,binary,file}=files
 const env={...process.env}
 delete env.GGML_BACKEND_PATH
 const plugin=join('vulkan','ggml-vulkan.dll')
 const gpuEnv={...env,GGML_BACKEND_PATH:plugin}
 const options={cwd:folder,windowsHide:true,encoding:'utf8',maxBuffer:1024*1024}
 const until=Date.now()+60000
 const args=['-m',file,'-t','4','-c','1024','-n','110','--temp','0',
  '--no-warmup','--no-conversation','--no-display-prompt','--no-escape','--simple-io','-f',prompt]
 if(env.DMS_DEVICE!=='cpu'&&existsSync(join(folder,plugin))){
  let devices=[]
  try{
   const list=await execute(binary,['--list-devices'],{...options,env:gpuEnv,timeout:5000})
   devices=qwenDevices(list.stdout+'\n'+list.stderr)
  }catch{
   console.warn('离线Qwen未能枚举Vulkan设备，将使用CPU')
  }
  for(const card of devices){
   // 给CPU回退保留时间，仍遵守原接口的总超时
   const timeout=Math.min(22000,until-Date.now()-15000)
   if(timeout<1000)break
   try{
    const {stdout,stderr}=await execute(binary,[...args,'-dev',card.id,'-ngl','99','-lv','4'],
     {...options,env:gpuEnv,timeout})
    const layers=/offloaded (\d+)\/(\d+) layers to GPU/.exec(stderr)
    if(!layers||Number(layers[1])===0||!stderr.includes(card.id+' model buffer'))continue
    if(!verifiedAnswer(stdout,context))break
    return {stdout,device:card.id,deviceName:card.name,gpuLayers:Number(layers[1])}
   }catch{
    // 子进程错误可能包含本地问题的内容，只记录设备名称
    console.warn('离线Qwen未能在该显卡完成推理，改用备用设备',card.name)
   }
  }
 }
 const {stdout}=await execute(binary,[...args,'-ngl','0','-dev','none'],
  {...options,env,timeout:Math.max(1,until-Date.now())})
 return {stdout,device:'cpu',deviceName:'CPU',gpuLayers:0}
}

let generating=false
export async function qwenAnswer(root,input){
 if(generating)throw Error('qwen_busy')
 if(!qwenReady(root))throw Error('qwen_unavailable')
 const context=qwenContext(input)
 const files=paths(root)
 let folder
 generating=true
 try{
  folder=await mkdtemp(join(tmpdir(),'dms-qa-'))
  const prompt=join(folder,'query.txt')
  await writeFile(prompt,context.prompt,{encoding:'utf8',flag:'wx',mode:0o600})
  const {stdout,device,deviceName,gpuLayers}=await generate(files,prompt,context)
  if(!verifiedAnswer(stdout,context))throw Error('qwen_inconsistent')
  const answer=stdout.split('[end of text]')[0].trim().replace(/^[：:]\s*/,'')
  return {answer:context.scope?'仅比较'+context.scope+'告警。'+answer:answer,model:modelName,
   evidence:context.evidence,device,deviceName,gpuLayers}
 }finally{
  generating=false
  if(folder){
   await unlink(join(folder,'query.txt')).catch(()=>{})
   await rmdir(folder).catch(()=>{})
  }
 }
}
