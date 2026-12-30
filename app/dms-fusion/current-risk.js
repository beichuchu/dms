import {isQualityAlert} from './visibility.js'
// Current risk uses only live active detections, never the historical last-unacknowledged record.
export function currentRiskEvents(trip,running){
 const m=trip?.last
 if(!running||!m||m.stalled)return []
 const events=[]
 if(m.valid&&!m.identityPaused){
  events.push(...Object.values(trip.active||{}).filter(e=>e?.alert))
  if(trip.remote){
   const names=new Set(m.activeAlerts||[])
   for(const e of trip.events||[])if(e.alert&&names.has(e.name)&&Number.isFinite(e.at)&&Number.isFinite(e.len)&&e.at<=m.at&&e.at+e.len*100>=m.at)events.push(e)
  }else{
   for(const alert of m.yoloAlerts||[]){
    const e=(trip.events||[]).findLast(x=>x.alert&&x.detector==='YOLO'&&x.name===alert.name&&x.triggerIndex===alert.triggerIndex)
    if(e)events.push(e)
   }
  }
 }
 if(m.poseOnly&&!m.stalled){for(const key of ['持续转头','低头','仰头']){const pose=trip.active?.[key];if(pose?.alert)events.push(pose)}}
 const quality=trip.visibility?.event
 if(quality?.alert&&(!m.identityPaused||isQualityAlert(quality))&&m.visibilityAlert===quality.name&&m.issue===quality.name)events.push(quality)
 return [...new Set(events)].sort((a,b)=>Number((b.severity||b.metrics?.level)==='高风险')-Number((a.severity||a.metrics?.level)==='高风险')||(b.upgradedAt??b.triggerAt??b.at)-(a.upgradedAt??a.triggerAt??a.at))
}
export function currentRiskState(trip,running){
 const events=currentRiskEvents(trip,running),m=trip?.last
 const event=events[0]||null
 const level=event?(event.severity||event.metrics?.level||'预警'):!running?'未监控':!m?.valid||m.stalled||m.identityPaused?'未判定':m.level||'未判定'
 return {event,events,level}
}
