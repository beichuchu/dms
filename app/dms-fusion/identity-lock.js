// Opt-in local verification: unknown vectors are transient, never persist them.
export const modelId='sface-2021dec-0ba9fbfa'
const limit=.50,margin=.12
export function unit(v){
 if(!Array.isArray(v)||v.length!==128||!v.every(Number.isFinite))return null
 const n=Math.hypot(...v);return n>1e-8?v.map(x=>x/n):null
}
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0)
export function template(p){return p?.identity?.model===modelId?unit(p.identity.vector):null}
// An enrolled face must belong to only one local profile. Compare exact model vectors, never labels/IDs.
export function conflictingIdentity(vector,profiles,ownId){
 const v=unit(vector)
 return !!(v&&profiles.some(p=>p.id!==ownId&&template(p)&&dot(v,template(p))>=limit))
}
export function duplicateIdentity(profile,profiles){return conflictingIdentity(template(profile),profiles,profile?.id)}
export function observationFaces(obs){
 return Array.isArray(obs?.faces)&&obs.faces.length===obs.count&&obs.count<=4?obs.faces:[]
}
function rank(face,profiles){
 const v=unit(face?.vector)
 if(!v)return []
 return profiles.flatMap(p=>{const t=template(p);return t?[{id:p.id,score:dot(t,v)}]:[]}).sort((a,b)=>b.score-a.score)
}
export function faceMatch(observation,profiles,locked=null){
 const faces=observationFaces(observation)
 const ranked=faces.map(face=>({face,ranks:rank(face,profiles)}))
 const matched=ranked.flatMap(({face,ranks})=>{
  const best=ranks[0]
  return best&&best.score>=limit&&(!ranks[1]||best.score-ranks[1].score>=margin)&&!duplicateIdentity(profiles.find(p=>p.id===best.id),profiles)?[{id:best.id,box:face.box}]:[]
 })
 // Start only if one unique candidate; after explicit lock, never switch to another roster member.
 const selection=locked?matched.filter(x=>x.id===locked):matched
 if(selection.length!==1||!selection[0].box)return null
 const chosen=selection[0]
 if(ranked.filter(x=>x.ranks.some(r=>r.id===chosen.id&&r.score>=limit)).length!==1)return null
 return chosen
}
export function verificationStatus(observation,profiles){
 if(observation?.count>1)return {kind:'multiple',id:null}
 if(observation?.count!==1)return {kind:'no-face',id:null}
 const faces=observationFaces(observation),ranks=rank(faces[0],profiles),best=ranks[0]
 if(!best||best.score<limit)return {kind:'unknown',id:null}
 const match=faceMatch(observation,profiles)
 return match?{kind:'match',id:match.id}:{kind:'ambiguous',id:null}
}
export function candidate(observation,profiles){return faceMatch(observation,profiles)?.id??null}
export function compatibleBox(box,b){
 return !!(box&&b&&Math.abs(box.x-b.x)<.07&&Math.abs(box.y-b.y)<.12&&box.w/b.w>.7&&box.w/b.w<1.8)
}
export function identityRegion(faces,preferred){
 const boxes=faces.map((points,index)=>{
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y),w=Math.max(...xs)-Math.min(...xs),h=Math.max(...ys)-Math.min(...ys)
  return {index,x:Math.min(...xs)+w/2,y:Math.min(...ys)+h/2,w,h}
 })
 const candidates=boxes.filter(b=>compatibleBox(preferred,b))
 if(candidates.length!==1)return null
 const b=candidates[0],others=boxes.filter(x=>x.index!==b.index)
 let left=Math.max(0,b.x-.30),right=Math.min(1,b.x+.30)
 for(const o of others){const mid=(o.x+b.x)/2;if(o.x<b.x)left=Math.max(left,mid+.02);else right=Math.min(right,mid-.02)}
 const separated=others.every(o=>Math.abs(o.x-b.x)>=Math.max(.20,(o.w+b.w)*.65))&&left<b.x-b.w*.5&&right>b.x+b.w*.5
 return {index:b.index,x:b.x,left,right,faceBox:b,identitySeparated:separated}
}
export function enrollment(samples,profiles,ownId){
 if(samples.length<3)return null
 const values=samples.map(unit)
 if(values.some(x=>!x)||values.some(x=>values.some(y=>dot(x,y)<.65)))return null
 const mean=unit(values[0].map((_,i)=>values.reduce((s,v)=>s+v[i],0)))
 if(conflictingIdentity(mean,profiles,ownId)||values.some(v=>conflictingIdentity(v,profiles,ownId)))return null
 return {model:modelId,vector:mean,at:Date.now()}
}
 // Calibration identity uses only consented, exact single-face snapshots during the two frontal steps.
export function calibrationIdentity(enabled,profiles,ownId){
 const samples=[];let reason=null,started=false
 return {
  observe(m){if(enabled&&!reason){if(m.faceCount>1)reason='multiple';else if(started&&(!m.valid||m.faceCount!==1))reason='continuity'}},noteSample(){started=true},
  canSample(stage){return enabled&&!reason&&(stage===0||stage===3)&&samples.filter(x=>x.stage===stage).length<3},
  accept(stage,obs,m){
   if(!this.canSample(stage)||!m?.valid||m.faceCount!==1)return false
   if(obs?.count>1){reason='multiple';return false}if(obs?.count!==1)return false
   const face=observationFaces(obs)[0],vector=unit(face?.vector)
   if(!vector||!compatibleBox(face.box,m.region?.faceBox))return false
   if(conflictingIdentity(vector,profiles,ownId)){reason='duplicate';return false}
   if(samples.some(x=>dot(vector,x.vector)<.65)){reason='continuity';return false}
   samples.push({stage,vector});return true
  },
  get count(){return samples.length},stageCount(stage){return samples.filter(x=>x.stage===stage).length},
  get compromised(){return !!reason},get reason(){return reason},
  result(){return enabled&&!reason&&samples.some(x=>x.stage===0)&&samples.some(x=>x.stage===3)?enrollment(samples.map(x=>x.vector),profiles,ownId):null}
 }
}
export function stableIdentity(required=3){
 let last=null,count=0,at=0
 return {update(id,time){if(!Number.isFinite(time)||time<=at){last=null;count=0;return null};if(!id||time-at>1500||id!==last){count=0;last=id};at=time;if(id)count++;return count>=required?last:null},reset(){last=null;count=0;at=0}}
}
export function verifiedFrame(obs,m,profiles,locked){
 const match=locked?faceMatch(obs,profiles,locked):null
 return !!(match&&m.valid&&m.faceCount===obs.count&&compatibleBox(match.box,m?.region?.faceBox))
}
export function sameIdentityEpoch(frame,m,locked,epoch){
 return !!(locked&&m?.valid&&m.identityId===locked&&m.identityEpoch===epoch&&frame?.metrics?.valid&&frame.metrics.identityId===locked&&frame.metrics.identityEpoch===epoch)
}
export function captureFrame(video){
 const canvas=document.createElement('canvas')
 canvas.width=Math.min(video.videoWidth,640);canvas.height=Math.round(video.videoHeight*canvas.width/video.videoWidth)
 canvas.videoWidth=canvas.width;canvas.videoHeight=canvas.height;canvas.dmsSnapshot=true
 canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height)
 return canvas
}
export async function inspectFrame(frame,signal,onSubmitted){
 const jpeg=await new Promise(resolve=>frame.toBlob(resolve,'image/jpeg',.9))
 if(!jpeg){onSubmitted?.();throw Error('无法采集画面')}
 const request=fetch('/api/dms/identity',{method:'POST',body:jpeg,signal:AbortSignal.any([signal,AbortSignal.timeout(950)]),headers:{'X-DMS-Identity':'1'},cache:'no-store'})
 onSubmitted?.();const response=await request
 if(!response.ok)throw Error('本机身份验证不可用')
 return response.json()
}

// Consecutive on-device geometry is only a scene safety bridge, never a substitute for SFace.
// The personal identity threshold, enrollment and strong reacquisition remain unchanged.
export function poseContinuity({graceMs=3000,maxGap=750}={}){
 let anchorAt=null,last=null,reason='等待可靠身份锚',hint=null
 const valid=m=>m?.valid&&m.faceCount===1&&m.region?.faceBox&&[m.yaw,m.pitch,m.roll].every(Number.isFinite)&&!m.faceBlocked&&(!m.issue||['头发遮挡眼睛','眼部被遮挡'].includes(m.issue))
 const reset=()=>{anchorAt=null;last=null;hint=null}
 const remember=(m,at)=>{last={box:{...m.region.faceBox},yaw:m.yaw,pitch:m.pitch,roll:m.roll,at}}
 const reject=text=>{reason=text;return null}
 const geo=(a,b)=>{if(!a||!b||![a.x,a.y,a.w,a.h,b.x,b.y,b.w,b.h].every(Number.isFinite)||Math.min(a.w,a.h,b.w,b.h)<=0)return null;const w=Math.max(0,Math.min(a.x+a.w/2,b.x+b.w/2)-Math.max(a.x-a.w/2,b.x-b.w/2)),h=Math.max(0,Math.min(a.y+a.h/2,b.y+b.h/2)-Math.max(a.y-a.h/2,b.y-b.h/2));return {iou:w*h/(a.w*a.h+b.w*b.h-w*h),dx:Math.abs(a.x-b.x),dy:Math.abs(a.y-b.y),wr:b.w/a.w,hr:b.h/a.h}}
 const shape=(a,b,dt,foreign=false)=>{const g=geo(a,b);if(!g)return false;const travel=Math.min(.11,.045+dt*.00024);return g.iou>=(foreign?.18:.27)&&g.dx<=travel+(foreign?.045:0)&&g.dy<=travel+(foreign?.07:.02)&&g.wr>=.45&&g.wr<=2.1&&g.hr>=.55&&g.hr<=1.85}
 function angularOkay(m,dt){const yawLimit=Math.min(58,Math.max(24,dt*.30)),pitchLimit=Math.min(42,Math.max(20,dt*.23));return Math.abs(m.yaw-last.yaw)<=yawLimit&&Math.abs(m.pitch-last.pitch)<=pitchLimit&&Math.abs(m.roll-last.roll)<=Math.min(36,Math.max(20,dt*.19))}
 return {reset,strong(m,at){if(valid(m)&&!m.eyeBlocked){anchorAt=at;remember(m,at);reason='强身份已确认'}else{reset();reason='强身份画面不是可连续的单脸'}},
  candidate(obs,profiles,locked,at){hint=null;if(!last||anchorAt===null)return reject('没有可用的连续身份锚');const dt=at-last.at;if(dt<=0||dt>maxGap)return reject('画面时间间隔超限');if(at-anchorAt>graceMs)return reject('身份连续观察窗口已结束');if(!obs)return reject('身份检测结果不可用');if(![0,1].includes(obs.count))return reject('多人或人脸数量不明确');const status=verificationStatus(obs,profiles);if(status.kind==='ambiguous'||status.kind==='match'&&status.id!==locked)return reject('其他已录入身份或匹配冲突');if(obs.count===1){const face=observationFaces(obs)[0],own=rank(face,profiles).find(x=>x.id===locked);if(!shape(last.box,face?.box,dt,true))return reject('身份框与既有轨迹不连续');if(!own||own.score<.025)return reject('相似证据过弱，不能延续原驾驶员');hint={weak:own.score<.15}}return last.box},
  accept(m,at){const dt=last?at-last.at:0;if(!last||anchorAt===null||at-anchorAt>graceMs||dt<=0||dt>maxGap)return !!reject('画面时间或身份锚不连续');if(!valid(m))return !!reject('关键点、头姿不可用或面部遮挡');if(!shape(last.box,m.region.faceBox,dt))return !!reject('人脸位置或尺度突变');if(Math.abs(m.yaw)<23&&Math.abs(m.pitch)<18)return !!reject('未见明确偏航或俯仰，需强身份确认');if(hint?.weak&&Math.abs(last.yaw)<12&&Math.abs(last.pitch)<10)return !!reject('弱身份且缺少前一帧姿态延续');if(!angularOkay(m,dt)||(Math.sign(m.yaw)!==Math.sign(last.yaw)&&Math.abs(last.yaw)>12&&Math.abs(m.yaw)>12)||(Math.sign(m.pitch)!==Math.sign(last.pitch)&&Math.abs(last.pitch)>12&&Math.abs(m.pitch)>12))return !!reject('头姿方向或速度突变');remember(m,at);reason='单脸位置、时间、姿态连续';return true},
  get active(){return anchorAt!==null},get reason(){return reason}
 }
}