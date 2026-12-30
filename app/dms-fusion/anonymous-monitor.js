import {session,measure,turnObservationWindow} from './engine.js'
import {createBehaviorTracker,createYoloClient,driverVisible} from './yolo.js'
import {unit} from './identity-lock.js'
const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0)
const boxOf=m=>m?.region?.faceBox
export function anonymousEligible(m,obs){
 const b=boxOf(m)
 return !!(m?.valid&&m.faceCount===1&&(Math.abs(m.yaw)>=23||Math.abs(m.pitch)>=18)&&(!obs||obs.count===0||obs.count===1)&&b&&[b.x,b.y,b.w,b.h,m.yaw,m.pitch,m.roll].every(Number.isFinite)&&b.x>=.30&&b.x<=.70&&(!m.issue||['头发遮挡眼睛','眼部被遮挡'].includes(m.issue))&&!m.faceBlocked)
}
export function scenePoseEligible(m,obs,status,locked){return anonymousEligible(m,obs)&&status?.kind!=='ambiguous'&&!(status?.kind==='match'&&status.id!==locked)}
function sameBox(a,b){if(!a||!b||a.w<=0||a.h<=0||b.w<=0||b.h<=0)return false;const w=Math.max(0,Math.min(a.x+a.w/2,b.x+b.w/2)-Math.max(a.x-a.w/2,b.x-b.w/2)),h=Math.max(0,Math.min(a.y+a.h/2,b.y+b.h/2)-Math.max(a.y-a.h/2,b.y-b.h/2));return w*h/(a.w*a.h+b.w*b.h-w*h)>=.35&&Math.abs(a.x-b.x)<.08&&Math.abs(a.y-b.y)<.10}
// Transient, camera-only state. Never returned in a persisted driver's session or profile.
export function anonymousMonitor({makeYolo=createYoloClient}={}){
 let t=null,client=null,tracker=null,last=null
 function reset(){client?.close();tracker?.reset();t=client=tracker=last=null}
 function observe(frame,view,obs,at,status,{poseFallback=false}={}){
  if(!anonymousEligible(view,obs)){reset();return null}
  const b=boxOf(view),gap=last?at-last.at:0,slowSameTurn=!!(poseFallback&&last&&t?.turnEvidence&&gap>750&&gap<=1200&&Math.sign(view.yaw)===t.turnEvidence.direction&&Math.abs(view.yaw)>=23&&Math.abs(last.box.x-b.x)<=.10&&Math.abs(last.box.y-b.y)<=.12),vector=obs?.count===1?unit(obs.faces?.[0]?.vector):null,identified=status?.kind==='match'?status.id:null
  if(!last||at<=last.at||at-last.at>(slowSameTurn?1200:t?.turnEvidence?.missing?turnObservationWindow(t):750)||(!poseFallback&&!last.poseFallback&&!sameBox(last.box,b))||(poseFallback&&(Math.abs(last.box.x-b.x)>.16||Math.abs(last.box.y-b.y)>.18))||(last.identified&&identified&&last.identified!==identified)||(!poseFallback&&last.vector&&vector&&dot(last.vector,vector)<.35))reset()
  if(!t){t=session('本机摄像头');t.id=at;tracker=createBehaviorTracker()}
  last={box:{...b},at,vector,identified,poseFallback}
  // Extreme profiles have useful head pose but unreliable far-eye/mouth measurements.
  const side=poseFallback||Math.abs(view.yaw)>30||Math.abs(view.pitch)>25||view.eyeBlocked||!!view.issue
  const m=side?{valid:false,poseOnly:true,faceCount:1,yaw:view.yaw,pitch:view.pitch,roll:view.roll,poseCadenceGap:slowSameTurn,behavior:'匿名现场 · 仅头姿'}:{...view,behavior:'匿名现场 · 默认阈值',identityId:null}
  const count=t.events.length;let upgrades=[]
  if(!side){
   client??=makeYolo();if(client.covered(m,at)){reset();return {covered:true}}
   const fresh=client.take(),latest=client.latest
   const sent=client.sample(frame,at,t.n,t.last)
   const eligible=Boolean(latest&&fresh===latest&&driverVisible(latest,m,0,0,at)&&latest.metrics?.valid&&latest.metrics.faceCount===1)
   const result=tracker.update(eligible?fresh:null,at,t.n)
   upgrades=result.upgraded;t.events.push(...result.added)
   m.yoloObserved=Boolean(latest&&driverVisible(latest,m,0,0,at));m.yoloAlerts=result.active.map(({name,severity,triggerIndex})=>({name,severity,triggerIndex}))
   if(sent)Object.assign(sent,m)
  }else{client?.close();client=null;tracker.reset()}
  const localUpgrades=measure(t,m,at,null),events=[...t.events.slice(count).filter(e=>e.alert),...upgrades,...localUpgrades]
  for(const e of events){e.scope='anonymous-live';if(poseFallback)e.reason='现场中央单脸头姿连续超过原版告警阈值；身份未确认，仅现场提醒'}
  if(t.events.length>120)t.events=t.events.slice(-100)
  return {trip:t,events}
 }
 function suspend(at){if(!t?.turnEvidence||!last||at-last.at>turnObservationWindow(t)||at<=last.at){reset();return false}measure(t,{valid:false,poseHold:true},at);client?.close();client=null;tracker?.reset();return !!t.turnEvidence}
 return {observe,reset,suspend}
}