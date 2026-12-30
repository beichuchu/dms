import {stats,totalTicks,observedTicks,evidenceAt} from './engine.js'
import {visibilityTypes} from './visibility.js'
export const quickQuestions=[
  {
    "label": "本次最高风险",
    "question": "本次行程最危险的三个时刻是什么？请给出发生时间、原因和对应证据。"
  },
  {
    "label": "主要风险与改善重点",
    "question": "我的主要风险来自疲劳、分心还是危险行为？哪一项最需要改善？"
  },
  {
    "label": "与上次行程对比",
    "question": "和上一次行程相比，我的驾驶安全表现有什么变化？"
  },
  {
    "label": "三条优先驾驶建议",
    "question": "根据本次告警记录，给我三条有针对性的驾驶建议，并说明优先级。"
  },
  {
    "label": "疑似误报与证据复核",
    "question": "有没有可能误报的告警？我应该回看哪几条证据进行核实？"
  },
  {
    "label": "最长告警及升级耗时",
    "question": "哪次告警持续时间最长？从预警升级为高风险经历了多久？"
  },
  {
    "label": "低头与手机时间关联",
    "question": "低头和手机使用告警是否集中在相近时段？"
  },
  {
    "label": "反复出现的危险习惯",
    "question": "与历史行程相比，哪些危险习惯反复出现？我应该优先改善哪一个？"
  },
  {
    "label": "有效监测与盲区",
    "question": "本次有效监测时间有多少？是否存在人脸不可见造成的监测盲区？"
  }
]
const sec=v=>Number.isFinite(v)?v.toFixed(1)+' 秒':'未记录'
const date=v=>Number.isFinite(v)?new Date(v).toLocaleString('zh-CN',{hour12:false}):'未记录时间'
const high=e=>e.alert&&(e.severity||e.metrics?.level)==='高风险'
const refs=t=>(t.events||[]).map((e,index)=>({trip:t,index,e})).filter(x=>x.e.alert)
const sorted=a=>a.slice().sort((a,b)=>Number(high(b.e))-Number(high(a.e))||(b.e.len??-1)-(a.e.len??-1)||(b.e.at??0)-(a.e.at??0))
const category=e=>visibilityTypes.includes(e.name)?'画面可用性':/闭眼|慢眨眼|哈欠|疲劳|困倦/.test(e.name)?'疲劳':/低头|仰头|转头|视线|分心/.test(e.name)?'分心':/手机|电话|吸烟|喝水|双手离盘/.test(e.name)?'危险行为':'其他'
const advice={
 '疲劳':'出现困倦信号时在安全地点停车休息，不靠监测器继续疲劳驾驶。',
 '分心':'出发前设置导航，保持视线关注道路；停车后再操作设备。',
 '危险行为':'行驶时不手持手机，避免吸烟、饮水等造成注意力和双手脱离控制的动作。',
 '画面可用性':'停车后检查摄像头取景、光线和遮挡；盲区不等于驾驶安全。',
 '其他':'回看该类型证据，核实发生条件后再针对性调整。'
}
function groups(a){const map=new Map();for(const x of a){const name=category(x.e),g=map.get(name)||{name,n:0,high:0,items:[]};g.n++;g.high+=Number(high(x.e));g.items.push(x);map.set(name,g)}return [...map.values()].sort((a,b)=>b.high-a.high||b.n-a.n)}
function line({e}){return date(e.at)+' · '+e.name+' · '+(high(e)?'高风险':'预警')+' · 持续 '+sec(Number.isFinite(e.len)?e.len/10:NaN)+'\n原因：'+(e.reason||'未记录')+'；'+(e.image||e.savedImage||e.warningEvidence?.image||e.warningEvidence?.savedImage?'有报告证据可复核':'报告未标记有截图')}
const output=(text,items=[])=>({text,evidence:items.map(({trip,index})=>({trip,index})),quick:true})
export function quickAnswer(trip,question,{previous=null,history=[]}={}){
 const i=quickQuestions.findIndex(x=>x.question===question)
 if(i<0)return null
 const a=refs(trip),g=groups(a)
 if(i===0){
  const top=sorted(a).slice(0,3)
  return output(top.length?'按报告高风险优先、持续时间其次排序（不是事故概率）：\n'+top.map(line).join('\n\n')+(top.length<3?'\n仅有 '+top.length+' 条记录，不补造其余时刻。':''):'本次没有记录告警；不代表未出现真实风险。',top)
 }
 if(i===1){
  const risk=g.filter(x=>['疲劳','分心','危险行为'].includes(x.name))
  const counts=['疲劳','分心','危险行为'].map(name=>{const r=risk.find(x=>x.name===name);return name+' '+(r?.n??0)+' 次（高风险 '+(r?.high??0)+' 次）'})
  return output(counts.join('；')+'。'+(risk.length?'按高风险次数、再按告警次数，优先关注'+risk[0].name+'。'+advice[risk[0].name]:'没有这三类有效告警记录，无法判定主要风险。')+(g.some(x=>x.name==='画面可用性')?' 另外有画面可用性告警，监测可能不完整。':''),risk.length?sorted(risk[0].items).slice(0,2):[])
 }
 if(i===2){
  if(!previous)return output('没有更早的同来源行程可比较。')
  const cur=stats(trip),old=stats(previous),delta=Number.parseFloat(cur.ratio)-Number.parseFloat(old.ratio)
  return output('本次：有效监测 '+sec(observedTicks(trip)/10)+'，告警 '+cur.alerts+' 次，风险时长占比 '+cur.ratio+'。\n上次（'+date(previous.id)+'）：有效监测 '+sec(observedTicks(previous)/10)+'，告警 '+old.alerts+' 次，风险时长占比 '+old.ratio+'。\n'+(Number.isFinite(delta)?'风险时长占比变化 '+(delta>=0?'+':'')+delta.toFixed(1)+' 个百分点。':'有效观测不足，无法比较占比。')+' 告警次数还受行程时长与有效监测覆盖影响。')
 }
 if(i===3){
  if(!a.length)return output('没有可供针对性分析的告警记录，不能据此判定个人问题。一般原则：停车处理手机、保证休息、出发前确认取景与设备状态。')
  const items=g.slice(0,3);const lines=items.map((x,j)=>'优先级 '+(j+1)+'｜'+x.name+'（告警 '+x.n+' 次，高风险 '+x.high+' 次）：'+advice[x.name])
  if(items.length<3)lines.push('只有 '+items.length+' 类告警提供个性化依据，其他建议须结合更多记录。')
  return output(lines.join('\n'),items.flatMap(x=>sorted(x.items).slice(0,1)))
 }
 if(i===4){
  if(!a.length)return output('没有告警可供复核。仅凭报告不能判定是否误报。')
  const confidence=x=>Number.isFinite(x.e.confidence)?x.e.confidence:NaN
  const hasImage=x=>Boolean(x.e.image||x.e.savedImage||x.e.warningEvidence?.image||x.e.warningEvidence?.savedImage)
  const top=a.slice().sort((x,y)=>Number(hasImage(y))-Number(hasImage(x))||Number(visibilityTypes.includes(y.e.name))-Number(visibilityTypes.includes(x.e.name))||(Number.isFinite(confidence(x))&&Number.isFinite(confidence(y))?confidence(x)-confidence(y):0)||Number(high(y.e))-Number(high(x.e))).slice(0,3)
  return output('报告无法自动裁定误报；以下按有截图、画面异常、可比较置信度和风险等级优先复核。低置信度也不等于误报。\n'+top.map(x=>line(x)+(Number.isFinite(confidence(x))?'；模型检测置信度 '+(confidence(x)*100).toFixed(1)+'%':'')).join('\n\n'),top)
 }
 if(i===5){
  const top=a.filter(x=>Number.isFinite(x.e.len)&&x.e.len>=0).sort((x,y)=>y.e.len-x.e.len)[0]
  if(!top)return output('没有带有效持续时间的告警记录，无法确定最长一条。')
  const e=top.e,from=e.warningEvidence?.at??e.triggerAt
  const upgrade=Number.isFinite(from)&&Number.isFinite(e.upgradedAt)&&e.upgradedAt>=from?sec((e.upgradedAt-from)/1000):'未记录可核对的预警升级时间'
  return output(line(top)+'\n预警到高风险：'+upgrade+'。', [top])
 }
 if(i===6){
  const low=a.filter(x=>x.e.name==='低头'),phone=a.filter(x=>/手机|电话/.test(x.e.name))
  if(!low.length||!phone.length)return output('已记录低头 '+low.length+' 次、手机相关告警 '+phone.length+' 次；其中一类没有记录，无法判断时间关联。')
  const timed=x=>Number.isFinite(x.e.at)
  const pairs=low.filter(timed).flatMap(x=>phone.filter(timed).map(y=>({x,y,gap:Math.abs(x.e.at-y.e.at)/1000}))).sort((x,y)=>x.gap-y.gap)
  if(!pairs.length)return output('两类告警均有记录，但缺少可比较的发生时间。')
  const nearest=pairs[0],close=pairs.filter(x=>x.gap<=5)
  return output('低头 '+low.length+' 次、手机相关 '+phone.length+' 次；按两条告警开始时刻相差不超过5秒定义“相近”，共有 '+close.length+' 个告警配对（不是独立行程次数）。最近一对间隔 '+sec(nearest.gap)+'。'+(close.length?'存在时间接近现象，但不能证明低头由手机导致。':'按此窗口未发现接近配对。')+'\n'+line(nearest.x)+'\n'+line(nearest.y),[nearest.x,nearest.y])
 }
 if(i===7){
  const prior=history.filter(t=>t.id<trip.id&&t.end&&t.source===trip.source&&String(t.driverId)===String(trip.driverId))
  if(!prior.length)return output('没有更早的同驾驶员同来源行程，无法判定反复出现的习惯。')
  const now=new Map();for(const x of a){if(['其他','画面可用性'].includes(category(x.e)))continue;const arr=now.get(x.e.name)||[];arr.push(x);now.set(x.e.name,arr)}
  const recurring=[...now].map(([name,items])=>{const trips=prior.filter(t=>refs(t).some(x=>x.e.name===name));return {name,items,trips,high:items.filter(x=>high(x.e)).length}}).filter(x=>x.trips.length).sort((x,y)=>y.high-x.high||y.trips.length-x.trips.length||y.items.length-x.items.length)
  if(!recurring.length)return output('已比较 '+prior.length+' 趟历史同来源行程，未发现本次及历史均有记录的危险行为/疲劳/分心告警类型。缺失记录不能证明习惯不存在。')
  return output('比较 '+prior.length+' 趟历史同来源行程：\n'+recurring.map(x=>x.name+'：本次 '+x.items.length+' 次，出现于 '+x.trips.length+' 趟历史行程。').join('\n')+'\n优先复核 '+recurring[0].name+'（按本次高风险次数、历史出现趟数、当前次数排序）。'+advice[category(recurring[0].items[0].e)],recurring.slice(0,3).map(x=>sorted(x.items)[0]))
 }
 const duration=(trip.timing&&Number.isFinite(totalTicks(trip)))?totalTicks(trip)/10:NaN
 const observed=observedTicks(trip)/10
 const blind=a.filter(x=>/人脸不在|人脸被遮挡|关键点不可用|眼部被遮挡|头发遮挡眼睛|摄像头被/.test(x.e.name))
 return output('本次有效监测 '+sec(observed)+'；'+(Number.isFinite(duration)?'记录总时长 '+sec(duration)+'，未计入有效观测约 '+sec(Math.max(0,duration-observed))+'。':'旧版报告缺少精确总时长，无法计算未观测时长。')+'\n'+(blind.length?'有 '+blind.length+' 条画面或人脸不可用相关告警，可回看证据。':'未记录明确的人脸不可见/画面异常告警；仍不能排除短时遮挡或其他缺测。')+' 未观测时间可能来自停帧、身份未确认或摄像头遮挡，不能全部归因于人脸不可见。',sorted(blind).slice(0,3))
}
