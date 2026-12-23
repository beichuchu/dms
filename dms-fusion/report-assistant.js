import {stats,types} from './engine.js'
import {intent} from './intent.js'

const eventNames=[...types,'手机出现','视线偏离','安全带提醒'].sort((a,b)=>b.length-a.length)
const aliases=[
 [/手机|电话|发消息/,/手机|电话/,'手机相关事件'],
 [/抽烟|香烟/,/吸烟|抽烟/,'吸烟'],
 [/看别处|没看前面|眼睛.*偏/,/视线/,'视线偏离'],
 [/疲劳|困倦/,/疲劳|困倦|闭眼|哈欠/,'疲劳相关事件'],
 [/眨眼/,/眨眼/,'眨眼'],
 [/闭眼/,/闭眼/,'闭眼']
]
const fixed=(value,places=1)=>Number.isFinite(value)?value.toFixed(places):'—'
const date=(value)=>new Date(value).toLocaleString('zh-CN',{hour12:false})
const spans=t=>(t.assessed??t.valid??0)/10
const result=(text,trips=[])=>({text,evidence:trips})

export function relativeTime(trip,event){
 const total=Math.max(0,Math.round((event.at-trip.id)/100))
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
 const exact=eventNames.find(name=>q.includes(name))
 const alias=aliases.find(([pattern])=>pattern.test(q))
 if(exact)return {label:exact,test:e=>e.name===exact}
 if(alias)return {label:alias[2],test:e=>alias[1].test(e.name)}
 return null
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
 if(!found.length)return result('这次行程没有记录'+label+'。')
 found.sort((a,b)=>{
  if(isLongest)return (b.event.len??0)-(a.event.len??0)||b.event.at-a.event.at
  if(isHighest)return Number(eventLevel(b.event)==='高风险')-Number(eventLevel(a.event)==='高风险')||
   (b.event.len??0)-(a.event.len??0)||b.event.at-a.event.at
  return b.event.at-a.event.at
 })
 const refs=found.slice(0,single?1:3).map(({trip,index})=>({trip,index}))
 const prefix='共记录 '+found.length+' 次'+label+'。'+(found.length>refs.length&&!single?'下方列出最近 '+refs.length+' 次。':'')
 return result(prefix+'\n'+refs.map(evidenceLine).join('\n\n'),refs)
}
export function answerTrip(trip,question,{previous=null,focus=null}={}){
 const q=question.trim()
 const data=stats(trip)
 const plan=intent(q)
 if(/^(?:帮我|请)?(?:关闭|启动|取消|停止|控制|确认已关注|删除)/.test(q))return result('这个页面提供记录查询。修改监控设置请使用监控页的控制按钮。')
 const filter=matches(q)
 if(focus?.trip===trip&&trip.events[focus.index]&&/刚才|这条|那条|这次告警|那次|它|为什么|原因|截图|证据|持续.*多久/.test(q)&&
  !/最严重|最长|最近|对比|上次|几次|多少次|全程/.test(q)&&(!filter||filter.test(trip.events[focus.index]))){
  return result(evidenceLine(focus),[focus])
 }
 if(plan==='compare'||/对比|比较|相比|比上|哪次更/.test(q)){
  if(!previous)return result('这位驾驶员没有更早的同来源行程可以比较。')
  const old=stats(previous)
  const alerts=data.alerts-old.alerts
  const change=Number.parseFloat(data.ratio)-Number.parseFloat(old.ratio)
  const describe=(name,t,s)=>name+' '+date(t.id)+'，有效监测 '+fixed(spans(t))+' 秒，告警 '+s.alerts+' 次，风险时长占比 '+s.ratio+'。'
  const delta=Number.isFinite(change)?(Math.abs(change)<.0001?'风险时长占比持平。':'风险时长占比'+(change>0?'上升 ':'下降 ')+fixed(Math.abs(change))+' 个百分点。'):'两次记录的有效观测不足以比较风险时长占比。'
  return result(describe('本次',trip,data)+'\n'+describe('上次',previous,old)+'\n'+(alerts===0?'告警次数相同。':'本次'+(alerts>0?'多 ':'少 ')+Math.abs(alerts)+' 次告警。')+delta)
 }
 if(plan==='history'||/上次|历史/.test(q))return previous?result('同来源上次行程 · '+date(previous.id)+'\n'+summary(previous)):result('这位驾驶员没有更早的同来源行程。')
 if(/有效监测|这趟.*多久|全程.*多久|开了多久|行程.*时长/.test(q)||plan==='duration')return result('本次有效监测 '+fixed(spans(trip))+' 秒。')
 if(/风险(?:时长)?占比/.test(q))return result(data.ratio==='—'?'本次有效观测不足，无法计算风险时长占比。':'本次风险时长占比为 '+data.ratio+'，按有效观测时间计算。')
 if(/评分|指标|PERCLOS|EAR|MAR|分心程度/i.test(q)||(!filter&&plan==='metrics')){
  const m=trip.last
  if(!m?.valid&&!m?.yoloObserved)return result('该行程最后一帧缺少有效指标。')
  const eye=Number.isFinite(m.perclos)?fixed(m.perclos*100)+'%':'—'
  return result('最后一帧 · 疲劳 '+fixed(m.fatigue,2)+'，分心 '+fixed(m.distraction,2)+'，EAR '+fixed(m.ear,3)+'，MAR '+fixed(m.mar,3)+'，闭眼占比 '+eye+'。')
 }
 if(filter||plan==='events'||/告警|预警|事件|回看|最严重|最危险|最长|最值得/.test(q))return eventResults(trip,q,filter)
 if(plan==='report'||/总结|报告|概况|建议/.test(q))return result(summary(trip))
 return {...result('你可以问「这趟最值得回看哪次」「那次为什么报警」「手机相关事件有几次」或「和上次对比」。'),needsIntent:true}
}
