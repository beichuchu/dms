import {stats,types,observedTicks,evidenceAt} from './engine.js'
import {eventLevel} from './report-assistant.js'

const eventNames=new Set([...types,'手机出现','视线偏离','安全带提醒','困倦','疲劳驾驶','其他事件'])
const levels=new Set(['正常','预警','高风险','普通事件'])
const sources=new Set(['本机摄像头','演示回放','DMS 服务'])
const metricLimits={ear:[0,10],mar:[0,10],perclos:[0,1],fatigue:[0,1],distraction:[0,1],pitch:[-180,180],yaw:[-180,180],roll:[-180,180]}
const numeric=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max?Math.round(v*1000)/1000:null
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000?v:null
const eventName=v=>eventNames.has(v)?v:'其他事件'
const metrics=value=>Object.fromEntries(Object.entries(metricLimits).flatMap(([key,[min,max]])=>{
 const v=numeric(value?.[key],min,max)
 return v===null?[]:[[key,v]]
}))

export function sanitizeCloudReport(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return null
 const counts={}
 for(const name of eventNames){
  const n=count(value.counts?.[name])
  if(n!==null)counts[name]=n
 }
 const seen=new Set()
 const events=(Array.isArray(value.events)?value.events:[]).slice(0,24).flatMap(e=>{
  const index=count(e?.index)
  if(index===null||seen.has(index))return []
  seen.add(index)
  return [{
   index,name:eventName(e.name),severity:levels.has(e.severity)?e.severity:'普通事件',
   offsetSeconds:numeric(e.offsetSeconds,0,864000),durationSeconds:numeric(e.durationSeconds,0,864000),
   detectionConfidencePercent:numeric(e.detectionConfidencePercent,0,100),
   metrics:metrics(e.metrics),hasScreenshot:e.hasScreenshot===true
  }]
 })
 return {
  source:sources.has(value.source)?value.source:'其他来源',observedSeconds:numeric(value.observedSeconds,0,864000),
  alertCount:count(value.alertCount),highRiskCount:count(value.highRiskCount),totalEvents:count(value.totalEvents),
  riskPercent:numeric(value.riskPercent,0,100),counts,events,lastMetrics:metrics(value.lastMetrics),
  focusIndex:seen.has(value.focusIndex)?value.focusIndex:null
 }
}

export function cloudReport(trip,focus=null,includeEvents=true){
 if(!trip)return null
 const result=stats(trip)
 const counts={}
 for(const [key,n] of Object.entries(result.counts)){
  const name=eventName(key)
  counts[name]=(counts[name]||0)+n
 }
 const alerts=trip.events.map((e,index)=>({e,index})).filter(({e})=>e.alert)
 const priority=alerts.slice().sort((a,b)=>Number(eventLevel(b.e)==='高风险')-Number(eventLevel(a.e)==='高风险')||
  (b.e.len??0)-(a.e.len??0)).slice(0,5)
 const longest=alerts.slice().sort((a,b)=>(b.e.len??0)-(a.e.len??0)).slice(0,2)
 const focusIndex=focus?.trip===trip?focus.index:null
 const recent=trip.events.slice(-24).map((e,i)=>Math.max(0,trip.events.length-24)+i).reverse()
 const indices=includeEvents?[...new Set([focusIndex,...priority.map(x=>x.index),...longest.map(x=>x.index),...recent])]:
  []
 const events=indices.filter(index=>index!=null&&trip.events[index]).slice(0,24).map(index=>{
  const e=trip.events[index]
  const confidence=Number.isFinite(e.confidence)?Math.round(e.confidence*100):Number(/YOLO\s*置信度\s*(\d{1,3})%/.exec(e.reason??'')?.[1])
  return {
   index,name:e.name,severity:eventLevel(e),offsetSeconds:(evidenceAt(e)-trip.id)/1000,
   durationSeconds:e.len/10,detectionConfidencePercent:confidence,
   metrics:e.metrics,hasScreenshot:Boolean(e.image||e.savedImage)
  }
 })
 return sanitizeCloudReport({
  source:trip.source,observedSeconds:observedTicks(trip)/10,
  alertCount:result.alerts,highRiskCount:alerts.filter(({e})=>eventLevel(e)==='高风险').length,
  totalEvents:trip.events.length,riskPercent:Number.parseFloat(result.ratio),counts,lastMetrics:trip.last,
  events,focusIndex
 })
}
