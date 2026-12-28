// 用本机模拟响应验证接口配置、数据边界和离线报告分析的事实校验
import test from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {createOpenAIAssistant} from '../openai-assistant.mjs'
import {completionURL,compatibleAnswer,qwenContext,verifiedAnswer,qwenDevices} from '../report-models.mjs'
import {answerTrip,reportScope} from '../dms-fusion/report-assistant.js'

const config={url:'https://model.example/v1/',model:'custom-zh',key:'simulation-only'}
test('模拟Vulkan列表保留设备编号、优先独显并排除软件渲染器',()=>{
 const rows=[
  'Available devices:',
  ' Vulkan0: Intel(R) UHD Graphics 770 (8192 MiB, 7700 MiB free)',
  ' Vulkan1: NVIDIA GeForce RTX 3060 (12288 MiB, 6200 MiB free)',
  ' Vulkan2: llvmpipe (LLVM) (16384 MiB, 16000 MiB free)'
 ]
 assert.deepEqual(qwenDevices(rows.join('\r\n')).map(item=>item.id),['Vulkan1','Vulkan0'])
 assert.deepEqual(qwenDevices('Available devices:\n'),[])
})
const report={
 source:'本机摄像头',observedSeconds:231,alertCount:2,highRiskCount:1,riskPercent:1.9,focusIndex:4,
 counts:{吸烟:1,摄像头被部分遮挡:1},
 events:[
  {index:4,name:'摄像头被部分遮挡',severity:'预警',offsetSeconds:9,durationSeconds:2.2},
  {index:7,name:'吸烟',severity:'高风险',offsetSeconds:38,durationSeconds:3.8}
 ]
}
const input={question:'总结本次行程',report}

test('日常问法按具体事件读取数据，不把有没有理解为对比，也不把监测时理解为总时长',()=>{
 for(const [question,expected] of [
  ['这次有没有过低头','低头'],['监测时人脸被挡过吗','人脸被遮挡'],['饮水的时间有多久','喝水'],
  ['头发挡眼有没有提示','头发遮挡眼睛'],['画面黑掉多久','摄像头被完全遮挡'],
  ['镜头是不是被手挡了一部分','摄像头被部分遮挡'],['我脸离开画面了吗','人脸不在摄像头范围内']
 ]){
  const ctx=qwenContext({report,question})
  assert.equal(ctx.name,expected)
  assert.equal(ctx.time||ctx.history||ctx.compare,false)
 }
 assert.equal(reportScope('有没有手机使用').compare,false)
 assert.equal(reportScope('两次的风险占比有变化吗').compare,true)
 const zero=qwenContext({report,question:'画面黑掉多久'})
 assert.equal(verifiedAnswer('本次缺少摄像头被完全遮挡记录。',zero),true)
 assert.equal(verifiedAnswer('本次缺少摄像头被部分遮挡记录。',zero),false)
 const one=qwenContext({report,question:'摄像头被部分遮挡过吗'})
 assert.equal(verifiedAnswer('本次缺少摄像头被部分遮挡记录。',one),false)
})

test('单项告警和总告警变化方向相反时，网页与模型按同一范围作答',()=>{
 const question='低头告警这次比上次多吗'
 const prior={...report,alertCount:1,counts:{低头:1}}
 const ctx=qwenContext({report,previous:prior,question})
 assert.equal(ctx.scope,'低头')
 assert.equal(ctx.direction,'减少')
 assert.equal(verifiedAnswer('与上次相比，告警次数增加。',ctx),false)
 const trip={id:10000,end:13000,timing:2,events:[{alert:true,name:'吸烟'},{alert:true,name:'喝水'}],risk:1,valid:30,last:{}}
 const previous={...trip,id:1000,end:5000,events:[{alert:true,name:'低头',at:3000,severity:'预警'}]}
 assert.match(answerTrip(trip,question,{previous}).text,/低头.*本次 0 次，上次 1 次。.*减少 1 次/)
 const detail=answerTrip(trip,'前一次有没有发生过低头',{previous})
 assert.match(detail.text,/上次行程[\s\S]*1 次低头/)
 assert.equal(detail.evidence[0].trip,previous)
})
const reply=(content,finish_reason='stop')=>Response.json({choices:[{message:{content},finish_reason}]})

test('兼容地址支持基础路径、完整路径和本机服务，禁止携带用户信息、查询参数和明文公网地址',()=>{
 for(const url of ['https://model.example','https://model.example/v1/','https://model.example/v1/chat/completions/']){
  assert.equal(completionURL(url),'https://model.example/v1/chat/completions')
 }
 assert.equal(completionURL('https://host.test/compatible-mode/v1'),'https://host.test/compatible-mode/v1/chat/completions')
 assert.equal(completionURL('http://127.0.0.1:11434/v1'),'http://127.0.0.1:11434/v1/chat/completions')
 for(const url of ['text','file:///test','http://model.example','https://name@host.test','https://host.test/key?x=1','https://host.test/#a']){
  assert.throws(()=>completionURL(url),/compatible_url/)
 }
})

test('兼容服务处理有无结构化证据的回答，授权信息仅在请求头中传输',async()=>{
 const answer=await compatibleAnswer(input,config,'系统提示',async(url,request)=>{
  assert.equal(url,'https://model.example/v1/chat/completions')
  assert.equal(request.redirect,'error')
  assert.equal(request.headers.authorization,'Bearer simulation-only')
  assert(!request.body.includes(config.key))
  const data=JSON.parse(request.body)
  assert.equal(data.model,config.model)
  assert.equal(data.stream,false)
  assert.deepEqual(JSON.parse(data.messages[1].content),input)
  return reply('\x60\x60\x60json\n{"answer":"核对烟支位置。","evidence":[7,7,81,"4",4]}\n\x60\x60\x60')
 })
 assert.deepEqual(answer,{model:config.model,answer:'核对烟支位置。',evidence:[7,4]})
 const local=await compatibleAnswer(input,{url:'http://localhost:18090',model:'offline'},'',async(_,req)=>{
  assert(!req.headers.authorization)
  return reply('这是本机测试响应。')
 })
 assert.deepEqual(local,{model:'offline',answer:'这是本机测试响应。',evidence:[]})
})

test('接口请求不完整、授权失败、限流、回显密钥和截断时提供可识别的错误',async()=>{
 const ask=(fn,settings=config)=>compatibleAnswer(input,settings,'模拟提示',fn)
 for(const [status,reason]of [[401,'api_authorization_failed'],[403,'api_authorization_failed'],[429,'api_rate_or_quota'],[502,'compatible_response']]){
  await assert.rejects(ask(async()=>new Response('拒绝模拟请求',{status})),{message:reason})
 }
 await assert.rejects(ask(()=>reply('部分内容','length')),/api_incomplete/)
 await assert.rejects(ask(()=>reply(config.key)),/compatible_response/)
 await assert.rejects(ask(()=>reply(''),{...config,model:''}),/compatible_model/)
 await assert.rejects(ask(()=>reply(''),{...config,key:''}),/compatible_key/)
 await assert.rejects(ask(()=>reply(''),{...config,key:'模拟\n字符串'}),/compatible_key/)
})

test('新入口只接收同源请求，投递匿名指标，离线失败不能转发给其他服务',async()=>{
 let calls=0
 const api=createOpenAIAssistant({root:'missing-folder',sendJson:(_,status,body)=>({status,body}),fetchResponse:async(_,opts)=>{
  calls++
  const body=JSON.parse(opts.body)
  const data=JSON.parse(body.messages[1].content)
  assert(!JSON.stringify(data).includes('模拟隐私字段'))
  assert.equal(data.report.events[0].metrics.pitch,14.5)
  return reply('已核对报告。')
 }})
 const noisy={...report,name:'模拟隐私字段',key:'模拟隐私字段',events:[{...report.events[0],image:'模拟隐私字段',metrics:{pitch:14.5,iris:'模拟隐私字段'}}]}
 const call=async(provider,origin='http://127.0.0.1:8000')=>{
  const req=Readable.from([Buffer.from(JSON.stringify({provider,question:input.question,report:noisy,settings:config}))])
  req.method='POST'
  req.headers={'content-type':'application/json',host:'127.0.0.1:8000',origin}
  return api(req,{},'/api/dms/assistant/answer')
 }
 assert.equal((await call('compatible','')).status,403)
 assert.equal((await call('compatible','https://unknown.example')).status,403)
 assert.equal((await call('other')).status,400)
 assert.equal((await call('qwen')).body.error,'qwen_unavailable')
 assert.equal(calls,0)
 assert.equal((await call('compatible')).status,200)
 assert.equal(calls,1)
})

test('离线提示只依据所选记录，能区分重点事件、监测质量和无记录的行为',()=>{
 const focus=qwenContext(input)
 assert.equal(focus.name,'吸烟')
 assert.deepEqual(focus.evidence,[7])
 assert.match(focus.prompt,/有效秒=231，告警=2，风险占比=1.9%/)
 assert.match(focus.prompt,/关注=吸烟，次数=1，等级=高风险，持续秒=3.8/)
 assert(verifiedAnswer('先复核吸烟高风险记录。',focus))
 for(const text of ['吸烟预警。','未记录吸烟高风险。','吸烟高风险出现多次。','吸烟高风险和喝水。','吸烟高风险3次。','模拟数据中吸烟高风险。','吸烟高风险但']){
  assert.equal(verifiedAnswer(text,focus),false,text)
 }
 const quality=qwenContext({...input,question:'镜头遮挡有几次'})
 assert.equal(quality.name,'摄像头被部分遮挡')
 assert(verifiedAnswer('摄像头被部分遮挡影响了监测可靠性。',quality))
 assert(!verifiedAnswer('摄像头被部分遮挡属于高风险行为。',quality))
 const absent=qwenContext({...input,question:'喝水出现过吗'})
 assert(!absent.count)
 assert(verifiedAnswer('未见喝水告警记录。',absent))
 assert(!verifiedAnswer('未见告警，但已触发了喝水预警。',absent))
 assert(!verifiedAnswer('没有记录告警。',absent))
 assert.throws(()=>qwenContext({...input,question:'上次记录'}),/qwen_no_history/)
})

test('两次行程比较只接受程序核对过的告警方向，历史缺失和模拟来源需说明',()=>{
 for(const [n,direction]of [[1,'增加'],[2,'持平'],[5,'减少']]){
  const ctx=qwenContext({question:'和上次比告警是多了还是少了',report,previous:{...report,alertCount:n}})
  assert.equal(ctx.direction,direction)
  assert.match(ctx.prompt,new RegExp('告警次数变化='+direction))
  assert(verifiedAnswer('告警次数'+direction+'。',ctx))
  assert(!verifiedAnswer('告警次数增加或减少。',ctx))
 }
 const ctx=qwenContext({question:'和上次相比',report:{...report,source:'演示回放'}})
 assert(!verifiedAnswer('无法比较。',ctx))
 assert(verifiedAnswer('模拟数据缺少历史，无法比较。',ctx))
 assert(!verifiedAnswer('模拟数据缺少历史，告警增加。',ctx))
})

test('问答按实际行为筛选，烟支数量或饮水量不能从告警次数推断',()=>{
 for(const [question,expected] of [
  ['这次有点烟吗','吸烟'],['有吸过烟吗','吸烟'],['路上抽了几根烟','吸烟'],['喝过水没有','喝水'],
  ['开车喝了几次水','喝水'],['喝了几口饮料','喝水'],['碎发把眼睛遮住了吗','头发遮挡眼睛'],
  ['镜头有没有被遮住','摄像头被部分遮挡'],['低过头没有','低头']
 ]){
  assert.equal(qwenContext({report,question}).name,expected,question)
 }
 const events=[{name:'吸烟',at:2000,alert:true},{name:'吸烟',at:3000,alert:true},{name:'喝水',at:5000,alert:true}]
 const trip={id:1000,end:9000,timing:2,events,risk:1,valid:60,last:{}}
 assert.match(answerTrip(trip,'刚才抽了几根烟').text,/2 次吸烟.*无法推算实际用量/)
 assert.match(answerTrip(trip,'吸烟和喝水各几次').text,/吸烟 2 次，喝水 1 次/)
 assert.throws(()=>qwenContext({report,question:'喝水和吸烟各有几次'}),/qwen_multiple/)
})

test('同一行为可有多个等级，比较高风险次数时排除普通预警和不完整的摘要',()=>{
 const trip={...report,counts:{吸烟:2},events:[report.events[1],{...report.events[1],index:3,severity:'预警'}]}
 const previous={...trip,alertCount:3,counts:{吸烟:3},events:[...trip.events,{...trip.events[1],index:4}]}
 assert.equal(qwenContext({report:trip,question:'吸烟中高风险几次'}).count,1)
 assert.equal(qwenContext({report:trip,previous,question:'高风险吸烟警告和上次比怎样'}).direction,'持平')
 assert.equal(qwenContext({report:trip,previous,question:'与上次比高风险几次'}).direction,'持平')
 const partial={...previous,highRiskCount:8}
 assert.throws(()=>qwenContext({report:trip,previous:partial,question:'高风险吸烟和上次比'}),/qwen_incomplete/)
 const build=(id,src)=>({id,end:id+5000,timing:2,risk:1,valid:50,last:{},events:src.events.map(e=>({...e,at:id+1000,alert:true}))})
 const detail=answerTrip(build(9000,trip),'高风险吸烟和上次比',{previous:build(1000,previous)})
 assert.match(detail.text,/高风险吸烟告警本次 1 次，上次 1 次。次数持平/)
})

test('兼容模型声称没有告警或给出相反的总数时，网页应保留报告统计',async()=>{
 const ask=(text,overrides={})=>compatibleAnswer({...input,...overrides},config,'说明',async()=>reply(text))
 for(const text of ['这份模拟数据报告没有告警。','本次未出现任何报警。','本次共发生了3次告警。','告警总数为0次。']){
  await assert.rejects(ask(text),/compatible_inconsistent/)
 }
 for(const text of ['没有高风险告警。','本次记录 2 次告警。','没有其他告警。','如果没有告警，请检查设备。']){
  const report={...input.report,highRiskCount:0}
  assert.equal((await ask(text,{report})).answer,text)
 }
 const none={...input.report,alertCount:0,events:[],counts:{},highRiskCount:0}
 const single={...input.report,alertCount:1}
 await assert.rejects(ask('模拟回放中，有两条告警记录。',{report:single}),/compatible_inconsistent/)
 await assert.rejects(ask('本次共十二次告警。'),/compatible_inconsistent/)
 assert.equal((await ask('本次有两条告警。')).answer,'本次有两条告警。')
 assert.equal((await ask('建议先复核其中一条告警。')).answer,'建议先复核其中一条告警。')
 await assert.rejects(ask('一共1次告警。',{report:none}),/compatible_inconsistent/)
 assert.equal((await ask('上次没有告警。',{previous:none,question:'上次的情况'})).answer,'上次没有告警。')
 assert.equal((await ask('没有告警。',{question:'喝水告警有几次'})).answer,'没有告警。')
})
