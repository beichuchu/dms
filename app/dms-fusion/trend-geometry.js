import {isQualityAlert} from './visibility.js'
export const gapLabel='缺测连接（仅示意，不计入统计）'
const finite=Number.isFinite
const isMeasured=(m,k)=>m?.valid!==false&&finite(m?.[k])
const missing=m=>m?.valid===false||!finite(m?.f)&&!finite(m?.d)
const ordered=samples=>(samples||[]).filter(m=>finite(m?.at)).slice().sort((a,b)=>a.at-b.at)
export function plotGeometry(samples,key,{start,end,x0=0,x1=800,y0=0,y1=100}={}){
 const points=ordered(samples),span=Math.max(1,end-start)
 const x=at=>x0+Math.min(1,Math.max(0,(at-start)/span))*(x1-x0)
 const y=value=>y1-Math.min(1,Math.max(0,value))*(y1-y0)
 const xy=(at,value)=>x(at).toFixed(2)+' '+y(value).toFixed(2)
 let solid='',bridge='',last=null,broken=false
 for(const m of points){
  if(!isMeasured(m,key)){broken=true;continue}
  if(!last){
   if(broken||m.at>start)bridge+='M'+xy(start,m[key])+' L'+xy(m.at,m[key])+' '
   solid+='M'+xy(m.at,m[key])+' '
  }else if(broken){
   bridge+='M'+xy(last.at,last[key])+' L'+xy(m.at,m[key])+' '
   solid+='M'+xy(m.at,m[key])+' '
  }else solid+='L'+xy(m.at,m[key])+' '
  last=m;broken=false
 }
 if(last&&broken)bridge+='M'+xy(last.at,last[key])+' L'+xy(end,last[key])+' '
 return {solid,bridge,measured:!!last}
}
export function qualityMark(event){
 if(!isQualityAlert(event))return null
 if(event.name==='驾驶员身份未确认')return {kind:'identity-exception',label:'身份未确认 · 监测质量（非个人风险）',color:'#e1243b'}
 if(event.name==='驾驶员身份观察受限'||event.name==='侧脸观察受限'||event.name==='人脸关键点不可用')return {kind:'pose-exception',label:event.name+' · 监测质量（非个人风险）',color:'#8254be'}
 return {kind:'quality-exception',label:event.name+' · 监测质量（非个人风险）',color:'#64758a'}
}
export function qualityMarkAt(event,fallback){return qualityMark(event)&&finite(event.at)?event.at:fallback}
export function unmarkedGaps(samples,events,{start,end}={}){
 const points=ordered(samples),ranges=[];let onset=null,poseAt=null
 for(const m of points){
  if(missing(m)){onset??=m.at;if(m.observation==="pose-limited")poseAt??=m.at}
  else if(onset!==null){ranges.push({at:onset,end:m.at,...(poseAt!==null?{poseAt}: {})});onset=null;poseAt=null}
 }
 if(onset!==null)ranges.push({at:onset,end,...(poseAt!==null?{poseAt}: {})})
 if(points[0]&&!missing(points[0])&&points[0].at>start)ranges.unshift({at:start,end:points[0].at})
 if(!points.length&&end>start)ranges.push({at:start,end})
 // Match actual event onset or overlap. Never invent the cause of a legacy missing sample.
 const quality=(events||[]).filter(qualityMark)
 return ranges.filter(r=>!quality.some(e=>finite(e.at)&&e.at<r.end&&(Math.max(e.lastAt??e.triggerAt??e.at,e.at+(e.len||0)*100)>=r.at))).map(r=>r.poseAt!==undefined?{at:r.poseAt,end:r.end,kind:"pose-limited"}:r)
}