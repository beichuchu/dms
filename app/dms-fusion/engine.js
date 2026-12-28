import {visibilityTypes,visibilityEvent} from './visibility.js'
import {hardwareCanvas} from './gpu.js'
export const types=['眨眼','慢眨眼','持续闭眼','哈欠','低头','仰头','持续转头','视线离开','手持电话','手机使用','吸烟','喝水','双手离盘',...visibilityTypes]
export const blank=()=>({valid:false,events:[]})
export function demo(i){
 const t=i/10, phase=t%30
 const blink=i%37===20||i%37===21,slow=phase>=6&&phase<6.6,closed=phase>=27
 const pitch=phase>=14&&phase<16?28:4*Math.sin(t),yaw=phase>=18&&phase<21?32:6*Math.cos(t)
 return {valid:true,ear:blink||slow||closed?.09:.31+.02*Math.cos(t),mar:phase>=9&&phase<11?.81:.18+.04*Math.sin(t),
 pitch,yaw,roll:3*Math.sin(t/2),gaze:phase>=3&&phase<5?'右侧':yaw>25?'左侧':'前方',behavior:phase>=23&&phase<25?'手持电话':'未触发',ms:24+i%7}
}
let model,objects,lastCheck=-Infinity,phone
let faceCanvas,gpuFailed=false,recovering=false
export const faceDevice=()=>model?(faceCanvas?'GPU':'CPU'):'加载中'
export async function loadFace(localPhone=true){
 if(model&&(!localPhone||objects))return
 const {FilesetResolver,FaceLandmarker,ObjectDetector}=await import('./vision_bundle.mjs')
 const files=await FilesetResolver.forVisionTasks('./wasm')
 const binary=await fetch(files.wasmBinaryPath)
 if(!binary.ok)throw Error('无法读取本地推理引擎')
 files.wasmBinaryPath=URL.createObjectURL(new Blob([await binary.arrayBuffer()],{type:'application/wasm'}))
 try{
 if(!model){
  const options={runningMode:'VIDEO',numFaces:4,outputFacialTransformationMatrixes:true}
  const canvas=gpuFailed?null:hardwareCanvas()
  if(canvas){
   let attempt
   try{
    attempt=await FaceLandmarker.createFromOptions(files,{...options,canvas,
     baseOptions:{modelAssetPath:'./face.task',delegate:'GPU'}})
    // 实际执行一次空画面检测，驱动或着色器无法使用时立即回退
    attempt.detectForVideo(new ImageData(64,64),0)
    model=attempt;faceCanvas=canvas
   }catch{
    try{attempt?.close()}catch{}
    gpuFailed=true
   }
  }
  model??=await FaceLandmarker.createFromOptions(files,{...options,baseOptions:{modelAssetPath:'./face.task',delegate:'CPU'}})
 }
 if(localPhone)objects??=await ObjectDetector.createFromOptions(files,{baseOptions:{modelAssetPath:'./objects.tflite'},runningMode:'VIDEO',categoryAllowlist:['cell phone'],scoreThreshold:.5})
 }finally{URL.revokeObjectURL(files.wasmBinaryPath)}
}
// 位置均为原始摄像头画面的归一化横坐标，镜像预览不改变计算
export const seat={center:.5,faceRadius:.20,bodyRadius:.30,border:.02}
export const maxFrameGap=750

// 按相同的时间窗口统计摄像头呈现的帧数和真正完成分析的帧数
export function frameRates(){
 const samples=[]
 let processed=0
 return {
  add(at,presented){
   const last=samples.at(-1)
   if(last&&(at<=last.at||at-last.at>maxFrameGap||presented<last.presented))samples.length=0
   samples.push({at,presented,processed:++processed})
   while(samples.length>2&&at-samples[1].at>=2000)samples.shift()
  },
  read(at){
   const first=samples[0],last=samples.at(-1)
   if(!last||at-last.at>maxFrameGap)return {input:0,processed:0}
   const span=last.at-first.at
   if(span<450)return null
   return {input:1000*(last.presented-first.presented)/span,processed:1000*(last.processed-first.processed)/span}
  }
 }
}

// 驾驶员始终位于画面中间。按脸的水平中心选择，邻座中线作为行为归属边界
export function selectDriver(faces){
 const centers=faces.map((points,index)=>{
  const xs=points.map(p=>p.x)
  const x=(Math.min(...xs)+Math.max(...xs))/2
  return {index,x,distance:Math.abs(x-seat.center)}
 }).sort((a,b)=>a.distance-b.distance)
 const driver=centers[0]
 if(!driver||driver.distance>seat.faceRadius)return null
 if(centers[1]&&centers[1].distance-driver.distance<seat.border)return null
 let left=seat.center-seat.bodyRadius,right=seat.center+seat.bodyRadius
 for(const other of centers.slice(1)){
  const middle=(other.x+driver.x)/2
  if(other.x<driver.x)left=Math.max(left,middle+seat.border)
  else right=Math.min(right,middle-seat.border)
 }
 return {index:driver.index,x:driver.x,left,right}
}

// 使用呈现帧序号判断停帧，播放时钟有可能在源画面不更新时继续走动
export function videoFrames(video){
 let presented=0,handle
 if(video.requestVideoFrameCallback){
  const mark=(_now,meta)=>{
   presented=meta.presentedFrames??presented+1
   handle=video.requestVideoFrameCallback(mark)
  }
  handle=video.requestVideoFrameCallback(mark)
 }
 let previous=-1,delivered=0
 const meter=frameRates()
 return {
  next(){
   if(video.readyState<2||!video.videoWidth)return false
   const quality=video.getVideoPlaybackQuality?.()
   const frame=quality?.totalVideoFrames||video.webkitDecodedFrameCount
    // 总帧数包含被浏览器丢弃的帧，只在真的交付新画面时启动一次分析
    const displayed=frame?Math.max(0,frame-(quality?.droppedVideoFrames??video.webkitDroppedFrameCount??0)):0
    if(frame&&!displayed)return false
    const current=displayed||presented||(handle==null?video.currentTime:0)
   if(previous===current)return false
   previous=current
    delivered=displayed||presented||delivered+1
   return true
  },
  complete(at){meter.add(at,delivered)},
  rates(at){return meter.read(at)},
  close(){if(handle!=null)video.cancelVideoFrameCallback(handle)}
 }
}

// 以两眼连线的法向为纵轴，鼻尖和下巴的投影比值不受画面缩放与头部侧倾影响
export function noseRatio(p){
 const dx=p[263][0]-p[33][0],dy=p[263][1]-p[33][1]
 const height=i=>dx*(p[i][1]-p[33][1])-dy*(p[i][0]-p[33][0])
 const chin=height(152)
 return chin>1?height(1)/chin:null
}
export function camera(video,ctx,show,localPhone=true,visibility=null){
 const start=performance.now()
 if(recovering)return blank()
 let res
 try{
  if(faceCanvas?.getContext('webgl2')?.isContextLost())throw Error('显卡上下文已失效')
  res=model.detectForVideo(video,start)
 }catch(error){
  if(!faceCanvas)throw error
  // 运行中显卡驱动重置时不沿用上一帧的脸，也不退出整次行程
  try{model?.close()}catch{}
  model=faceCanvas=null;gpuFailed=recovering=true
  loadFace(localPhone).catch(()=>console.warn('人脸模型回退失败')).finally(()=>{recovering=false})
  return blank()
 }
 const region=selectDriver(res.faceLandmarks),faceCount=res.faceLandmarks.length
 // 分辨率未变时只清除叠加层，避免每帧重新分配画布
 if(ctx.canvas.width!==video.videoWidth||ctx.canvas.height!==video.videoHeight){
  ctx.canvas.width=video.videoWidth;ctx.canvas.height=video.videoHeight
 }else ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height)
 const points=region?res.faceLandmarks[region.index]:null
 const quality=visibility?.inspect(video,points,faceCount,start)
 if(!region||quality?.faceBlocked){
  // 多人位置冲突、仅有侧座人脸或镜头遮挡时，不尝试把行为归到驾驶员
  const locate=(!faceCount||Boolean(region))&&['人脸不在摄像头范围内','人脸被遮挡'].includes(quality?.issue)
  return {...blank(),...quality,faceCount,locate,ms:Math.round(performance.now()-start)}
 }
 const p=points.map(o=>[o.x*video.videoWidth,o.y*video.videoHeight])
 if(show)overlay(ctx,p)
 const dist=(a,b)=>Math.hypot(p[a][0]-p[b][0],p[a][1]-p[b][1])
 // 仅保留归一化的口部位置和双眼外角间距，供本帧小目标归属判断
 region.mouth={x:(points[13].x+points[14].x)/2,y:(points[13].y+points[14].y)/2,
  size:dist(33,263)/video.videoWidth}
 const ear=((dist(160,144)+dist(158,153))/dist(33,133)+(dist(385,380)+dist(387,373))/dist(362,263))/4
 const m=res.facialTransformationMatrixes[region.index].data,deg=180/Math.PI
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
 return {valid:true,...quality,region,faceCount,iris,ear,mar:dist(13,14)/dist(78,308),pitch,yaw,roll,
  noseRatio:noseRatio(p),gaze:ear<.2?'无法判定':Math.abs(yaw)>23||Math.abs(iris-.5)>.15?'偏离':'前方',
  behavior:localPhone&&phone?'画面中有手机':'未触发',ms:Math.round(performance.now()-start)}
}
export function overlay(ctx,p){
 if(!p.length)return
 const xs=p.map(v=>v[0]),ys=p.map(v=>v[1]),x=Math.min(...xs),y=Math.min(...ys)
 ctx.strokeStyle='#54efba';ctx.lineWidth=3;ctx.strokeRect(x,y,Math.max(...xs)-x,Math.max(...ys)-y)
 ctx.fillStyle='#6ee7ff';for(const [a,b] of p)ctx.fillRect(a-1,b-1,2,2)
}
export function session(source,preview=false){
 return {source,preview,id:Date.now(),events:[],samples:[],n:0,valid:0,assessed:0,yoloValid:0,
  risk:0,closed:0,window:[],active:{},since:{},last:blank(),timing:2}
}

// 时间戳均用毫秒，旧报告的时长字段继续保留十分之一秒的单位
export function totalTicks(t){
 if(!t.timing)return t.n
 return Math.max(0,((t.end??t.last.at??t.id)-t.id)/100)
}
export const observedTicks=t=>t.valid??t.assessed??0
export const evidenceAt=e=>e.imageAt??e.upgradedAt??e.triggerAt??e.at
export const isAlertLevel=level=>level==='预警'||level==='高风险'

// 低头时变换矩阵给出的角度可能较小。中等偏转和极侧脸需要鼻尖下移作为补充证据
// m已扣除个人正视角，ref允许使用旧版没有鼻尖参考值的档案
export function downward(m,ref,ongoing=false){
 if(m.pitch>20){
  // 接近侧脸又明显侧倾时，旋转矩阵的俯角可能偏大，不能只根据这一项追加低头
  if(Math.abs(m.yaw)>42&&Math.abs(m.roll)>18)return Number.isFinite(m.noseRatio)&&m.noseRatio>=.38
  return true
 }
 const margin=ongoing?2:0
 const personal=Number.isFinite(ref?.noseRatio)
 // 斜向下看时单靠俯角容易受偏航影响。要求眼鼻可见、侧倾小，并且鼻尖也明显下移
 if(Math.abs(m.yaw)>23){
  if(Math.abs(m.yaw)>36||Math.abs(m.roll)>18||m.issue||m.eyeBlocked||m.mar>=.45)return false
  if(!Number.isFinite(m.noseRatio)||m.noseRatio<.35)return false
  const drop=personal?m.noseRatio-ref.noseRatio:m.noseRatio
  return m.pitch>=(personal?9:11)-margin&&drop>=(personal?.058:.415)-(ongoing?.010:0)
 }
 if(Math.abs(m.roll)>28)return false
 if(m.pitch>=(ref?9.5:10)-margin)return true
 if(!Number.isFinite(m.noseRatio)||m.mar>.58)return false
 const drop=personal?m.noseRatio-ref.noseRatio:m.noseRatio
 // 回正时留出小幅迟滞，避免阈值附近的单帧抖动割裂同一次动作
 return m.pitch>=(personal?7.5:8.5)-margin&&drop>=(personal?.045:.405)-(ongoing?.012:0)
}

// 轻微低头需有个人基准和完整可见的面部，并排除单纯侧转、侧倾和张嘴
function subtleDown(m,ref,ongoing){
 if(!Number.isFinite(ref?.noseRatio)||!Number.isFinite(m.noseRatio)||m.issue||m.eyeBlocked)return false
 if(Math.abs(m.yaw)>18||Math.abs(m.roll)>18||m.mar>=.45)return false
 const drop=m.noseRatio-ref.noseRatio
 return m.noseRatio>=.34&&m.pitch>=(ongoing?4.5:6)&&drop>=(ongoing?.026:.035)
}

// 曲线保留状态切换和事件关键时刻，无效观测作为断点
export function samplePoint(t,m,n,force=false){
 const last=t.samples.at(-1)
 if(!force&&last&&m.at-last.at<1000&&m.level===last.level&&m.valid===last.valid&&
    Number.isFinite(m.fatigue)===Number.isFinite(last.f))return
 const point={n,at:m.at,f:m.fatigue??null,d:m.distraction??null,valid:m.valid,level:m.level}
 if(last?.at===point.at)t.samples[t.samples.length-1]=point
 else t.samples.push(point)
}
export function measure(s,m,at,ref=null){
 const n=s.n++,prev=s.last,upgraded=[]
 const gap=prev.at==null?0:at-prev.at
 const continuous=gap>0&&gap<=maxFrameGap
 const elapsed=continuous?gap/100:0
 s.last=m;m.at=at
 // 遮挡期间不能把跟踪器补出的眼部数据写入告警快照或风险曲线
 if(m.eyeBlocked){
  m.ear=null;m.gaze='无法判定';m.perclos=null;m.fatigue=null
  delete m.iris
 }
 if(m.yoloObserved&&prev.yoloObserved)s.yoloValid+=elapsed
 const visibility=visibilityEvent(s,m,at,n,continuous,(event,time,index)=>{
  upgradeEvent(event,time,index)
  upgraded.push(event)
 })
 if(visibility)m.visibilityAlert=visibility.name
 // 分别判断每个原因的等级，其他并发事件不会把本事件一同升为高风险
 const local=(key,test,limit,reason,score)=>{
  if(!test){delete s.active[key];delete s.since[key];return}
  const start=s.since[key]??={at,index:n}
  const ms=at-start.at
  if(ms<limit)return
  let e=s.active[key]
  const high=score>=.85
  if(!e){
   e={name:key,reason,alert:true,at:start.at,index:start.index,triggerAt:at,triggerIndex:n,
    severity:high?'高风险':'预警',metrics:{...m,level:high?'高风险':'预警'}}
   s.active[key]=e;s.events.push(e)
  }else if(high&&e.severity!=='高风险'){
   upgradeEvent(e,at,n)
   e.metrics={...m,level:e.severity}
   upgraded.push(e)
  }
  e.len=ms/100;e.endIndex=n;e.lastAt=at
 }
 // 无法估计角度时，仅在当前驾驶员眼鼻口均通过复核的情况下接续低头
 const sparse=!m.valid&&m.located&&m.issue==='人脸关键点不可用'&&Number.isFinite(m.downAt)&&
  m.downAt<=at&&at-m.downAt<=550&&!s.remote&&s.source==='本机摄像头'
 if(!continuous||!m.valid){
  const keep=continuous&&sparse&&s.since['低头']
  s.active=keep&&s.active['低头']?{'低头':s.active['低头']}:{}
  s.since=keep?{'低头':keep}:{};s.closed=0
  if(gap>maxFrameGap&&prev.valid)samplePoint(s,{at:prev.at+1,valid:false,level:'未判定'},n,true)
 }
 if(!m.valid){
  m.level=visibility?.severity||'未判定'
  if(sparse){
   const evidence=s.since['低头']??={at,index:n}
   // 同一条定位结果可用于多帧显示，但只能算一次独立检测
   if(evidence.lastDown==null||m.downAt>evidence.lastDown){
    evidence.firstDown??=m.downAt;evidence.lastDown=m.downAt
    evidence.hits=(evidence.hits||0)+1
   }
   if(s.active['低头']||evidence.hits>=3&&evidence.lastDown-evidence.firstDown>=500){
    local('低头',true,900,'中央人脸眼鼻口位置连续符合明显下倾特征，已通过多帧补充定位。完整关键点不可用，请核对画面',.65)
   }
   const event=s.active['低头']
   if(event){
    m.headDown=true
    if(m.level!=='高风险')m.level=event.severity
   }
  }
  if(m.located&&m.yoloAlerts?.length){
   if(m.yoloAlerts.some(e=>e.severity==='高风险'))m.level='高风险'
   else if(m.level!=='高风险')m.level='预警'
  }
  samplePoint(s,m,n,visibility?.triggerAt===at||upgraded.length>0||s.active['低头']?.triggerAt===at)
  return upgraded
 }
 s.observed=(s.observed||0)+1
 // 仅把两端均有驾驶员且帧间隔合理的时间计入个人监测
 const validElapsed=prev.valid?elapsed:0
 s.valid+=validElapsed;s.assessed=s.valid
 const eye=ref?(ref.open+ref.closed)/2:.2
 const mouth=ref?ref.rest+(ref.mouth-ref.rest)*.7:.58
 const turn=ref?Math.max(18,Math.min(32,ref.turn*1.25)):25
 if(ref){
  m.pitch-=ref.pitch;m.yaw-=ref.yaw;m.roll-=ref.roll
  m.gaze=m.eyeBlocked||m.ear<eye?'无法判定':Math.abs(m.yaw)>turn||Math.abs(m.iris-.5)>.15?'偏离':'前方'
 }
 delete m.iris
 if(m.eyeBlocked){
  delete s.active['持续闭眼'];delete s.since['持续闭眼']
 }
 const shut=!m.eyeBlocked&&m.ear<eye
 const eyes=s.since['持续闭眼']
 s.closed=shut&&eyes?(at-eyes.at)/100:0
 m.shut=s.closed
 // 高帧率不应让同一段闭眼在PERCLOS历史中占用更多样本
 if(!m.eyeBlocked&&(s.lastEyeSample==null||at-s.lastEyeSample>=100)){
  s.window.push(+shut);if(s.window.length>600)s.window.shift()
  s.lastEyeSample=at
 }
 m.perclos=m.eyeBlocked?null:m.perclos??s.window.reduce((a,b)=>a+b,0)/Math.max(1,s.window.length)
 const sleep=m.eyeBlocked?0:m.perclos*.8+s.closed/23
 const yawn=Math.max(0,m.mar-(ref?ref.rest+.05:.23))*.8
 const lookingAway=!['前方','无法判定'].includes(m.gaze)
 const yawScore=Math.abs(m.yaw)/(turn*1.84),pitchScore=Math.abs(m.pitch)/38
 const behaviorHigh=m.yoloAlerts?.some(e=>e.severity==='高风险')
 let behaviorScore=m.yoloAlerts?.length ? .65 : 0
 if(behaviorHigh)behaviorScore=.9
 m.fatigue??=m.eyeBlocked?null:Math.min(1,sleep+yawn)
 m.distraction??=Math.min(1,Math.max(yawScore,pitchScore,lookingAway ? .75 : 0,m.behavior==='手持电话' ? .95 : 0,behaviorScore))
 const count=s.events.length
 if(!s.remote){
  if(!shut&&eyes&&!s.active['持续闭眼']&&at-eyes.at<1000){
   const len=(at-eyes.at)/100
   s.events.push({name:len>=4?'慢眨眼':'眨眼',at:eyes.at,index:eyes.index,len,endIndex:n-1,metrics:prev,reason:'眼睛闭合后重新睁开',alert:false})
  }
  const pendingDown=!!s.since['低头']
  const clearDown=downward(m,ref,pendingDown&&!prev.subtleDown)
  m.subtleDown=!clearDown&&subtleDown(m,ref,pendingDown)
  m.headDown=clearDown||m.subtleDown
  const angleNote=m.headDown?'。同时检测到低头，俯视角可能使眼睛开合比偏低，请核对原图':''
  local('持续闭眼',shut,1000,'EAR低于'+eye.toFixed(3)+'持续至少1秒'+angleNote,sleep)
  local('哈欠',m.mar>mouth,800,'MAR超过'+mouth.toFixed(3)+'持续至少0.8秒',yawn)
  // 微小偏转需维持更久，已经形成的同一次低头仍只记录一个事件
  const downLimit=m.subtleDown?1100:600
  local('低头',m.headDown,downLimit,'头部持续下倾至少'+downLimit/1000+'秒，当前俯仰角'+m.pitch.toFixed(1)+'°'+(ref?'（已扣除正视角）':''),pitchScore)
  local('仰头',m.pitch< -20,800,'俯仰角低于−20°',pitchScore)
  local('持续转头',Math.abs(m.yaw)>turn,1000,'偏航角绝对值超过'+turn.toFixed(1)+'°',yawScore)
  local('视线离开',lookingAway,700,'视线偏离前方至少0.7秒',.75)
  local('手持电话',m.behavior==='手持电话',0,'模拟数据中的手持电话信号',.95)
  local('手机出现',m.behavior==='画面中有手机',800,'画面中持续检测到手机，需复核是否手持',.65)
 }
 m.turning=!!s.active['持续转头']
 const active=Object.values(s.active)
 if(visibility)active.push(visibility)
 if(!s.remote){
  if(behaviorHigh||active.some(e=>e.severity==='高风险'))m.level='高风险'
  else if(active.length||m.yoloAlerts?.length)m.level='预警'
  else m.level=Math.max(m.fatigue,m.distraction)>=.6?'观察中':'正常'
 }
 s.scoreSums??={f:0,d:0,eyeTicks:0}
 if(validElapsed){
  // 眼部不可测的时间不能当作疲劳评分为零的时间计入周平均值
  if(Number.isFinite(prev.fatigue)&&Number.isFinite(m.fatigue)){
   s.scoreSums.f+=prev.fatigue*validElapsed
   s.scoreSums.eyeTicks+=validElapsed
  }
  s.scoreSums.d+=(prev.distraction??0)*validElapsed
  if(isAlertLevel(prev.level))s.risk+=validElapsed
 }
 samplePoint(s,m,n,s.events.length!==count||upgraded.length>0||visibility?.triggerAt===at)
 return upgraded
}

// 触发证据在升级前单独保留，确认过的预警升级后需要再次确认
export function upgradeEvent(e,at,index){
 e.warningEvidence={at:e.triggerAt,index:e.triggerIndex,metrics:e.metrics,reason:e.reason,
  confidence:e.confidence,box:e.box,image:e.image,imageAt:e.imageAt}
 if(e.ack){e.warningAck=e.ack;delete e.ack}
 delete e.image;delete e.imageAt
 e.severity='高风险';e.upgradedAt=at;e.upgradedIndex=index
}
export function flaggedMetrics(s,overview=new Set()){
 const m=s.last,flags=new Set()
 if(m.yoloAlerts?.length&&!s.end){overview.add('行为识别');flags.add('行为识别')}
 if(m.visibilityAlert&&!s.end){flags.add('监测画面');overview.add('监测画面')}
 if(!m.valid&&m.headDown&&!s.end)flags.add('头姿').add('低头 / 仰头')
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
 if(alerts.some(e=>visibilityTypes.includes(e.name)))advice.push('请检查取景范围、镜头和眼周遮挡，画面异常期间的指标可能不完整。')
 if(alerts.some(e=>/闭眼|哈欠|疲劳/.test(e.name)))advice.push('出现疲劳相关信号，建议在安全地点停车休息。')
 if(alerts.some(e=>/低头|仰头|转头|视线|分心/.test(e.name)))advice.push('回看视线和头姿变化，行驶前完成导航设置。')
 if(alerts.some(e=>/电话|手机/.test(e.name)))advice.push('行驶中避免手持电话，停车后再处理消息。')
 if(alerts.some(e=>/吸烟|喝水|双手离盘/.test(e.name)))advice.push('请回看分心行为，保持对方向盘和道路的注意。')
 // 历史数据沿用原有风险占比分母，无法由降采样曲线精确恢复每段状态
 const assessed=observedTicks(s)>0?(s.timing?observedTicks(s):(s.assessed??s.valid)):0
 return {counts,alerts:alerts.length,ratio:assessed?(s.risk/assessed*100).toFixed(1)+'%':'—',advice:advice.join(' ')||(!assessed?'缺少有效观测，无法评估。':alerts.length?'请逐条核对预警原因。':'未记录预警，请保持专注。')}
}
