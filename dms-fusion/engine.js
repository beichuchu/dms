export const types=['眨眼','慢眨眼','持续闭眼','哈欠','低头','仰头','持续转头','视线离开','手持电话','手机使用','吸烟','喝水','双手离盘']
export const blank=()=>({valid:false,events:[]})
export function demo(i){
 const t=i/10, phase=t%30
 const blink=i%37<2,slow=phase>=6&&phase<6.6,closed=phase>=27
 const pitch=phase>=14&&phase<16?28:4*Math.sin(t),yaw=phase>=18&&phase<21?32:6*Math.cos(t)
 return {valid:true,ear:blink||slow||closed?.09:.31+.02*Math.cos(t),mar:phase>=9&&phase<11?.81:.18+.04*Math.sin(t),
 pitch,yaw,roll:3*Math.sin(t/2),gaze:phase>=3&&phase<5?'右侧':yaw>25?'左侧':'前方',behavior:phase>=23&&phase<25?'手持电话':'未触发',ms:24+i%7}
}
let model,objects,lastCheck=-Infinity,phone
export async function loadFace(localPhone=true){
 if(model&&(!localPhone||objects))return
 const {FilesetResolver,FaceLandmarker,ObjectDetector}=await import('./vision_bundle.mjs')
 const files=await FilesetResolver.forVisionTasks('./wasm')
 const binary=await fetch(files.wasmBinaryPath)
 if(!binary.ok)throw Error('无法读取本地推理引擎')
 files.wasmBinaryPath=URL.createObjectURL(new Blob([await binary.arrayBuffer()],{type:'application/wasm'}))
 try{
 model??=await FaceLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'./face.task'},runningMode:'VIDEO',numFaces:1,outputFacialTransformationMatrixes:true})
 if(localPhone)objects??=await ObjectDetector.createFromOptions(files,{baseOptions:{modelAssetPath:'./objects.tflite'},runningMode:'VIDEO',categoryAllowlist:['cell phone'],scoreThreshold:.5})
 }finally{URL.revokeObjectURL(files.wasmBinaryPath)}
}
export function camera(video,ctx,show,localPhone=true){
 const start=performance.now(),res=model.detectForVideo(video,start),points=res.faceLandmarks[0]
 ctx.canvas.width=video.videoWidth;ctx.canvas.height=video.videoHeight
 if(!points)return blank()
 const p=points.map(o=>[o.x*video.videoWidth,o.y*video.videoHeight])
 if(show)overlay(ctx,p)
 const dist=(a,b)=>Math.hypot(p[a][0]-p[b][0],p[a][1]-p[b][1])
 const ear=((dist(160,144)+dist(158,153))/dist(33,133)+(dist(385,380)+dist(387,373))/dist(362,263))/4
 const m=res.facialTransformationMatrixes[0].data,deg=180/Math.PI
 const yaw=Math.asin(Math.max(-1,Math.min(1,-m[2])))*deg,pitch=Math.atan2(m[6],m[10])*deg,roll=Math.atan2(m[1],m[0])*deg
 const iris=(dist(468,33)/dist(133,33)+dist(473,362)/dist(362,263))/2
 if(localPhone&&objects&&start-lastCheck>350){
  phone=objects.detectForVideo(video,start).detections[0]?.boundingBox
  lastCheck=start
 }
 if(localPhone&&phone&&show){
  ctx.strokeStyle='#ff985a'
  ctx.strokeRect(phone.originX,phone.originY,phone.width,phone.height)
 }
 return {valid:true,iris,ear,mar:dist(13,14)/dist(78,308),pitch,yaw,roll,gaze:ear<.2?'无法判定':Math.abs(yaw)>23||Math.abs(iris-.5)>.15?'偏离':'前方',behavior:localPhone&&phone?'画面中有手机':'未触发',ms:Math.round(performance.now()-start)}
}
export function overlay(ctx,p){
 if(!p.length)return
 const xs=p.map(v=>v[0]),ys=p.map(v=>v[1]),x=Math.min(...xs),y=Math.min(...ys)
 ctx.strokeStyle='#54efba';ctx.lineWidth=3;ctx.strokeRect(x,y,Math.max(...xs)-x,Math.max(...ys)-y)
 ctx.fillStyle='#6ee7ff';for(const [a,b] of p)ctx.fillRect(a-1,b-1,2,2)
}
export function session(source,preview=false){
 return {source,preview,id:Date.now(),events:[],samples:[],n:0,valid:0,risk:0,closed:0,window:[],active:{},last:blank()}
}
export function measure(s,m,at,ref=null){
 const n=s.n++,prev=s.last
 s.last=m;m.at=at
 const elapsed=prev.at&&s.source!=='演示回放'?Math.min(3,Math.max(0,(at-prev.at)/100)):1
 if(!m.valid){
  s.active={};s.closed=0
  if(m.yoloObserved){
   m.distraction=behaviorScore(m.yoloAlerts)
   m.level=behaviorLevel(m.yoloAlerts)
   recordRisk(s,m,prev,n,at,elapsed)
  }
  return
 }
 s.observed=(s.observed||0)+1
 s.valid+=elapsed
 const eye=ref?(ref.open+ref.closed)/2:.2
 const mouth=ref?ref.rest+(ref.mouth-ref.rest)*.7:.58
 const turn=ref?Math.max(18,Math.min(32,ref.turn*1.25)):25
 if(ref){
  m.pitch-=ref.pitch;m.yaw-=ref.yaw;m.roll-=ref.roll
  m.gaze=m.ear<eye?'无法判定':Math.abs(m.yaw)>turn||Math.abs(m.iris-.5)>.15?'偏离':'前方'
 }
 delete m.iris
 const shut=m.ear<eye
 s.closed=shut?s.closed+1:0
 s.window.push(+shut);if(s.window.length>600)s.window.shift()
 m.perclos=m.perclos??s.window.reduce((a,b)=>a+b,0)/s.window.length
 const local=(key,test,limit,reason,alert=true)=>{
  const k=key+'Frames',count=m[k]=test?(prev[k]||0)+1:0
  if(!test){delete s.active[key];return}
  if(count===limit){
   const e={name:key,reason,alert,at:at-(limit-1)*100,index:n-limit+1,len:limit,metrics:m}
   s.active[key]=e;s.events.push(e)
  }else if(s.active[key])s.active[key].len++
 }
 if(!s.remote){
  if(!shut&&prev.shut&&prev.shut<10)s.events.push({name:prev.shut>=4?'慢眨眼':'眨眼',at:at-prev.shut*100,index:n-prev.shut,len:prev.shut,metrics:prev,reason:'眼睛闭合后重新睁开',alert:false})
  local('持续闭眼',shut,10,'EAR 低于 '+eye.toFixed(3)+' 持续至少 1 秒')
  local('哈欠',m.mar>mouth,8,'MAR 超过 '+mouth.toFixed(3)+' 持续至少 0.8 秒')
  local('低头',m.pitch>20,8,'俯仰角超过 20°')
  local('仰头',m.pitch< -20,8,'俯仰角低于 −20°')
  local('持续转头',Math.abs(m.yaw)>turn,10,'偏航角绝对值超过 '+turn.toFixed(1)+'°')
  local('视线离开',!['前方','无法判定'].includes(m.gaze),7,'视线偏离前方至少 0.7 秒')
  local('手持电话',m.behavior==='手持电话',1,'行为信号触发')
  local('手机出现',m.behavior==='画面中有手机',8,'画面中持续检测到手机，需人工复核是否手持')
 }
 m.shut=s.closed
 m.fatigue??=Math.min(1,m.perclos*.8+s.closed/23+Math.max(0,m.mar-(ref?ref.rest+.05:.23))*.8)
 m.distraction??=Math.min(1,Math.max(Math.abs(m.yaw)/(turn*1.84),Math.abs(m.pitch)/38,!['前方','无法判定'].includes(m.gaze)?.75:0,m.behavior==='手持电话'?.95:0,behaviorScore(m.yoloAlerts)))
 m.level??=Math.max(m.fatigue,m.distraction)>=.85?'高风险':Object.keys(s.active).length||Math.max(m.fatigue,m.distraction)>=.6?'预警':'正常'
 recordRisk(s,m,prev,n,at,elapsed)
}
function behaviorLevel(alerts){
 return alerts?.some(e=>e.severity==='高风险')?'高风险':alerts?.length?'预警':'正常'
}
function behaviorScore(alerts){
 const level=behaviorLevel(alerts)
 return level==='高风险'?.9:level==='预警'?.65:0
}
function recordRisk(s,m,prev,n,at,elapsed){
 s.assessed=(s.assessed||0)+elapsed
 s.scoreSums??={f:0,d:0}
 s.scoreSums.f+=(m.fatigue??0)*elapsed
 s.scoreSums.d+=m.distraction*elapsed
 if(m.level!=='正常')s.risk+=elapsed
 if(n%10===0||(!prev.valid&&!prev.yoloObserved)||m.valid!==prev.valid||m.level!==prev.level)s.samples.push({n,at,f:m.fatigue??null,d:m.distraction})
}
export function flaggedMetrics(s,overview=new Set()){
 const m=s.last,flags=new Set()
 if(m.yoloAlerts?.length&&!s.end)overview.add('行为识别')
 if(!m.valid||s.end)return flags
 const active=s.remote?[
  ...(Array.isArray(m.activeAlerts)?m.activeAlerts:[]),
  ...s.events.filter(e=>e.alert&&e.at<=m.at&&e.at+e.len*100>m.at).map(e=>e.name)
 ]:Object.keys(s.active)
 if(m.fatigue>=.6&&m.level!=='正常')overview.add('疲劳等级')
 for(const name of active){
  if(/疲劳|困倦|闭眼|哈欠/.test(name))overview.add('疲劳等级')
  if(name==='持续闭眼'||name==='哈欠')overview.add('EAR / MAR')
  if(name==='视线离开'||name==='视线偏离')overview.add('视线方向')
  if(/电话|手机|吸烟|抽烟|危险行为|安全带/.test(name)||name===m.behavior)overview.add('行为识别')
  if(name==='持续闭眼')flags.add('眼睛开合比（EAR）').add('连续闭眼')
  if(name==='哈欠')flags.add('嘴巴开合比（MAR）').add('哈欠')
  if(name==='视线离开'||name==='视线偏离')flags.add('视线偏离')
  if(name==='低头'||name==='仰头')flags.add('头姿').add('低头 / 仰头')
  if(name==='持续转头')flags.add('头姿').add('持续转头')
 }
 return flags
}
export function stats(s){
 const alerts=s.events.filter(e=>e.alert),counts={}
 for(const e of s.events)counts[e.name]=(counts[e.name]||0)+1
 const advice=[]
 if(alerts.some(e=>/眼|哈欠|疲劳/.test(e.name)))advice.push('出现疲劳相关信号，建议在安全地点停车休息。')
 if(alerts.some(e=>/头|视线|分心/.test(e.name)))advice.push('回看视线和头姿变化，行驶前完成导航设置。')
 if(alerts.some(e=>/电话|手机/.test(e.name)))advice.push('行驶中避免手持电话，停车后再处理消息。')
 if(alerts.some(e=>/吸烟|喝水|双手离盘/.test(e.name)))advice.push('请回看分心行为，保持对方向盘和道路的注意。')
 const assessed=s.assessed??s.valid
 return {counts,alerts:alerts.length,ratio:assessed?(s.risk/assessed*100).toFixed(1)+'%':'—',advice:advice.join(' ')||(!assessed?'缺少有效观测，无法评估。':alerts.length?'请逐条核对预警原因。':'未记录预警，请保持专注。')}
}
