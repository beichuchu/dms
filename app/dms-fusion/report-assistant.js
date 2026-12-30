import {stats,types,observedTicks,evidenceAt} from './engine.js'
import {intent} from './intent.js'
import {quickAnswer} from './quick-questions.js'

const eventNames=[...types,'手机出现','视线偏离','安全带提醒'].sort((a,b)=>b.length-a.length)
const smokeQuery=/吸烟|抽烟|点烟|香烟|烟头|烟支|(?:抽|吸|点)(?:了|过|着|没|完)?(?:几|多少|一|两|\d+)?(?:次|根|支|口)?烟/
const drinkQuery=/喝水|喝饮料|喝东西|水杯|杯子|饮水|杯底|水瓶|喝(?:了|过|没|完)?(?:几|多少|一|两|\d+)?(?:次|口|杯|瓶)?(?:水|饮料|茶|咖啡)/
const aliases=[
 [/手机|电话|发消息/,/手机|电话/,'手机相关事件'],
 [smokeQuery,/吸烟|抽烟/,'吸烟'],
 [drinkQuery,/喝水/,'喝水'],
 [/刘海|头发|碎发|发丝/,/头发遮挡眼睛/,'头发遮挡眼睛'],
 [/眼部遮挡|眼[睛部周]?.*(?:挡|遮)|(?:挡|遮).*眼睛/,/眼部被遮挡|头发遮挡眼睛/,'眼部遮挡'],
 [/脸.*离开|人脸出框|人脸不在|超出取景|脸.*出画|人脸.*范围外|脸.*没入镜|脸.*没拍到/,/人脸不在摄像头范围内/,'人脸不在摄像头范围内'],
 [/人脸.*挡|脸.*(?:被挡|被遮)|挡住脸|遮住脸/,/人脸被遮挡/,'人脸被遮挡'],
 [/(?:镜头|摄像头).*(?:全部|完全|全被|全挡|全遮)|黑屏|画面黑|全挡.*镜头/,/摄像头被完全遮挡/,'摄像头被完全遮挡'],
 [/(?:镜头|摄像头).*(?:局部|部分|一半)/,/摄像头被部分遮挡/,'摄像头被部分遮挡'],
 [/(?:挡|遮).*(?:镜头|摄像头)|(?:摄像头|镜头).*(?:挡|遮)/,/摄像头被/,'摄像头遮挡'],
 [/低(?:过|了|着|下|几次|了几次|了多少次)头|头往下|头低下/,/低头/,'低头'],
 [/抬头|仰(?:过|了|着)头|头往上/,/仰头/,'仰头'],
 [/离开方向盘|方向盘|离盘/,/双手离盘/,'双手离盘'],
 [/转头|扭头/,/持续转头/,'持续转头'],
 [/看别处|没看前面|眼睛.*偏/,/视线/,'视线偏离'],
 [/疲劳|困倦|犯困|很困/,/疲劳|困倦|闭眼|哈欠/,'疲劳相关事件'],
 [/眨眼/,/眨眼/,'眨眼'],
 [/闭眼/,/闭眼/,'闭眼']
]
const fixed=(value,places=1)=>Number.isFinite(value)?value.toFixed(places):'—'
const date=(value)=>new Date(value).toLocaleString('zh-CN',{hour12:false})
const spans=t=>observedTicks(t)/10
const result=(text,trips=[])=>({text,evidence:trips})

export function relativeTime(trip,event){
 const total=Math.max(0,Math.round((evidenceAt(event)-trip.id)/100))
 return String(Math.floor(total/600)).padStart(2,'0')+':'+String(Math.floor(total/10)%60).padStart(2,'0')+'.'+total%10
}
export function eventLevel(event){
 if(!event.alert)return '普通事件'
 return (event.severity||event.metrics?.level)==='高风险'?'高风险':'预警'
}
function evidenceLine({trip,index}){
 const event=trip.events[index]
 const duration=Number.isFinite(event.len)?'，持续 '+fixed(event.len/10)+' 秒':''
 return relativeTime(trip,event)+' · '+event.name+' · '+eventLevel(event)+duration+'\n'+(event.reason||'这条记录没有保存触发说明。')
}
function matches(q){
 // 两类行为同时出现在问题中时，展示各自的次数，避免只选其中一个
 if(smokeQuery.test(q)&&drinkQuery.test(q))return {label:'吸烟和喝水',test:e=>e.name==='吸烟'||e.name==='喝水',pair:true}
 const exact=eventNames.find(name=>q.includes(name))
 const alias=aliases.find(([pattern])=>pattern.test(q))
 if(exact)return {label:exact,test:e=>e.name===exact}
 if(alias)return {label:alias[2],test:e=>alias[1].test(e.name)}
 return null
}
// 本地统计和离线模型复用同一查询范围，避免把“有没有低头”匹配到“风险有没有改善”
export function reportScope(q){
 const plan=intent(q),filter=matches(q)
 const compare=/相比|对比|比较|比上|上次比|比之前|比以前|比.*好点|风险.*改善|升高还是下降|变化趋势|前后两|对照上回|两次.*变化|哪次更|上一次和这次|和上次.*(?:多|少|变化)/.test(q)
 const history=!compare&&/上次|历史|前一次|上一次|上回|之前那次/.test(q)
 const time=!compare&&(/有效监测|有效时长|有效时间|监测时间|监测覆盖|可用时长|真正能观察的时间|看得清的总时间|开了多长时间|开了多久/.test(q)||
  !filter&&(plan==='duration'||/这趟.*多久|全程.*多久|行程.*时长/.test(q)))
 return {plan,filter,compare,history,time}
}
function summary(t){
 const data=stats(t)
 const high=t.events.filter(e=>eventLevel(e)==='高风险').length
 return '有效监测 '+fixed(spans(t))+' 秒。记录告警 '+data.alerts+' 次，其中高风险 '+high+' 次，风险时长占比 '+data.ratio+'。\n'+data.advice
}
function eventResults(t,q,filter){
 const highOnly=/高风险/.test(q)
 const includeOrdinary=Boolean(filter)||/全部事件|所有事件|普通事件/.test(q)
 const isLongest=/最长|最久/.test(q), isHighest=/最严重|最危险|最值得|优先|先回看/.test(q)
 const single=isLongest||isHighest||/最近|最后|哪一次|哪次|哪一条/.test(q)
 const found=t.events.map((event,index)=>({event,index,trip:t})).filter(({event})=>
  (includeOrdinary||event.alert)&&(!filter||filter.test(event))&&(!highOnly||eventLevel(event)==='高风险')&&
  (!/普通事件/.test(q)||!event.alert))
 const label=(highOnly?'高风险':'')+(filter?.label||(includeOrdinary?'事件':'告警'))
 const unit=/几根|几支|几口|几瓶|几杯|多少根|多少支|多少口|多少瓶|多少杯/.test(q)&&/吸烟|喝水/.test(label)
 const note=unit?'报告统计的是告警次数，无法推算实际用量。':''
 if(!found.length)return result('这次行程没有记录'+label+'。'+note)
 found.sort((a,b)=>{
  if(isLongest)return (b.event.len??0)-(a.event.len??0)||evidenceAt(b.event)-evidenceAt(a.event)
  if(isHighest)return Number(eventLevel(b.event)==='高风险')-Number(eventLevel(a.event)==='高风险')||
   (b.event.len??0)-(a.event.len??0)||evidenceAt(b.event)-evidenceAt(a.event)
  return evidenceAt(b.event)-evidenceAt(a.event)
 })
 const refs=found.slice(0,single?1:3).map(({trip,index})=>({trip,index}))
 let breakdown=''
 if(filter?.pair){
  const smoke=found.filter(({event})=>event.name==='吸烟').length
  breakdown='其中吸烟 '+smoke+' 次，喝水 '+(found.length-smoke)+' 次。'
 }
 const prefix='共记录 '+found.length+' 次'+label+'。'+breakdown+note+(found.length>refs.length&&!single?'下方列出最近 '+refs.length+' 次。':'')
 return result(prefix+'\n'+refs.map(evidenceLine).join('\n\n'),refs)
}
export function answerTrip(trip,question,{previous=null,focus=null,history:priorTrips=[]}={}){
 const q=question.trim();const shortcut=quickAnswer(trip,q,{previous,history:priorTrips});if(shortcut)return shortcut
 const data=stats(trip)
 const {plan,filter,compare,history,time}=reportScope(q)
 if(/^(?:帮我|请)?(?:关闭|启动|取消|停止|控制|确认(?:告警|预警|.*关注)|删除)/.test(q))return result('这个页面提供记录查询。修改监控设置请使用监控页的控制按钮。')
 if(!compare&&!history&&!time&&focus?.trip===trip&&trip.events[focus.index]&&/刚才|这条|那条|这次告警|那次|它|为什么|原因|截图|证据|持续.*多久/.test(q)&&
  !/最严重|最长|最近|对比|上次|几次|多少次|全程/.test(q)&&(!filter||filter.test(trip.events[focus.index]))){
  return result(evidenceLine(focus),[focus])
 }
 if(compare){
  if(!previous)return result('这位驾驶员没有更早的同来源行程可以比较。')
  const high=/高风险/.test(q)
  if(filter||high){
   const count=t=>t.events.filter(e=>e.alert&&(!filter||filter.test(e))&&(!high||eventLevel(e)==='高风险')).length
   const current=count(trip),old=count(previous)
   const delta=current-old
   return result((high?'高风险':'')+(filter?.label||'')+'告警本次 '+current+' 次，上次 '+old+' 次。'+
    (delta===0?'次数持平。':'本次'+(delta>0?'增加 ':'减少 ')+Math.abs(delta)+' 次。'))
  }
  const old=stats(previous)
  const alerts=data.alerts-old.alerts
  const change=Number.parseFloat(data.ratio)-Number.parseFloat(old.ratio)
  const describe=(name,t,s)=>name+' '+date(t.id)+'，有效监测 '+fixed(spans(t))+' 秒，告警 '+s.alerts+' 次，风险时长占比 '+s.ratio+'。'
  const delta=Number.isFinite(change)?(Math.abs(change)<.0001?'风险时长占比持平。':'风险时长占比'+(change>0?'上升 ':'下降 ')+fixed(Math.abs(change))+' 个百分点。'):'两次记录的有效观测不足以比较风险时长占比。'
  return result(describe('本次',trip,data)+'\n'+describe('上次',previous,old)+'\n'+(alerts===0?'告警次数相同。':'本次'+(alerts>0?'多 ':'少 ')+Math.abs(alerts)+' 次告警。')+delta)
 }
 if(history){
  if(!previous)return result('这位驾驶员没有更早的同来源行程。')
  const detail=(filter||/高风险/.test(q))&&!time?eventResults(previous,q,filter):result(summary(previous))
  return result('同来源上次行程 · '+date(previous.id)+'\n'+detail.text,detail.evidence)
 }
 if(time)return result('本次有效监测 '+fixed(spans(trip))+' 秒。')
 if(/风险(?:时长)?占比/.test(q))return result(data.ratio==='—'?'本次有效观测不足，无法计算风险时长占比。':'本次风险时长占比为 '+data.ratio+'，按有效观测时间计算。')
 if(/评分|指标|PERCLOS|EAR|MAR|分心程度|视线方向|头部姿态|疲劳值/i.test(q)||(!filter&&plan==='metrics')){
  const m=trip.last
  if(!m?.valid&&!m?.yoloObserved)return result('该行程最后一帧缺少有效指标。')
  if(!m.valid)return result('最后一帧未确认驾驶员，视线无法判定。行为识别 · '+(m.behavior||'—'))
  const eye=Number.isFinite(m.perclos)?fixed(m.perclos*100)+'%':'—'
  return result('最后一帧 · 疲劳 '+fixed(m.fatigue,2)+'，分心 '+fixed(m.distraction,2)+'，EAR '+fixed(m.ear,3)+'，MAR '+fixed(m.mar,3)+'，闭眼占比 '+eye+'。视线方向为'+(m.gaze||'无法判定')+'，俯仰、偏航和侧倾角分别为'+[m.pitch,m.yaw,m.roll].map(v=>fixed(v)+'°').join('、')+'。')
 }
 if(filter||plan==='events'||/高风险|告警|预警|警报|多少次警|事件|回看|最严重|最危险|最长|最值得/.test(q))return eventResults(trip,q,filter)
 if(plan==='report'||/总结|报告|概况|建议/.test(q))return result(summary(trip))
 return {...result('你可以问「这趟最值得回看哪次」「那次为什么报警」「手机相关事件有几次」或「和上次对比」。'),needsIntent:true}
}
