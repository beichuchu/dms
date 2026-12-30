import {selectDriver,upgradeEvent} from './engine.js'

const behaviorRules = {
  phone: {name:'手机使用', warning:1000, high:3000},
  smoking: {name:'吸烟', warning:1000, near:600, weak:850, high:3000,
   burst:{min:.50,clear:.68,hits:4,ms:450}},
  drinking: {name:'喝水', warning:1200, near:700, weak:900,
   burst:{min:.45,clear:.55,hits:3,ms:320}},
  hands_off: {name:'双手离盘', warning:1000}
}
const gapMs = 950
const intervalMs = 100

// 按双眼外角间距归一化，在口部附近复核弱框。杯子可从侧面或正面进入
function nearMouth(b,frame,region,mode='single'){
 const mouth=region?.mouth
 if(!mouth||!behaviorRules[b.en]?.near)return false
 const unit=mouth.size*frame.w,x=mouth.x*frame.w,y=mouth.y*frame.h
 const w=b.x2-b.x1,h=b.y2-b.y1
 if(!(unit>=12&&w>0&&h>0))return false
 const edge=Math.hypot(Math.max(0,b.x1-x,x-b.x2),Math.max(0,b.y1-y,y-b.y2))/unit
 const distance=Math.hypot((b.x1+b.x2)/2-x,(b.y1+b.y2)/2-y)/unit
 const size=Math.max(w,h)/unit
 // 对着镜头时投影会缩短，低分框必须贴近嘴部，排除横向露齿和贴着脸颊的长窄物品
 if(b.source==='head'&&b.en==='smoking'&&b.p<.40){
  return w/h>=.5&&w/h<=2&&edge<=.12&&distance<=.36&&size>=.065&&size<=.92
 }
 if(b.source==='head'&&b.en==='drinking'&&b.p<.30&&mode!=='paired'){
  return w/h>=.67&&w/h<=1.65&&edge<=.26&&distance<1.08&&size>=.30&&size<2.35
 }
 if(b.en==='smoking')return edge<=.33&&distance<.84&&size>=.055&&size<1.25
 // 原喝水框常覆盖人脸和容器，容器倾斜时可见杯底距离口部比杯沿更远
 if(mode==='wide')return edge<=.16&&distance<=1.15&&size>=.45&&size<4.5
 if(mode==='paired')return edge<=.70&&distance<=2.10&&size>=.22&&size<=3.35
 return edge<=.36&&distance<1.46&&size>=.22&&size<2.55
}

// 避免把已经检出的手机、另一种口部物品的局部误认成烟支或杯子
function conflicts(a,b){
 const w=Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1),h=Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1)
 if(w<=0||h<=0)return false
 return w*h>.3*Math.min((a.x2-a.x1)*(a.y2-a.y1),(b.x2-b.x1)*(b.y2-b.y1))
}

// 尺度和位置同时突变时，不能把两个低可信目标拼成一次持续动作
function jumps(last,box){
 if(!last||(!last.candidate&&!box.candidate))return false
 const size=b=>Math.max(b.x2-b.x1,b.y2-b.y1)
 const shift=Math.hypot(box.x1+box.x2-last.x1-last.x2,box.y1+box.y2-last.y1-last.y2)/2
 const larger=Math.max(size(last),size(box))
 return shift>Math.max(12,larger*1.5)||larger>Math.min(size(last),size(box))*3.6
}

// 只有单人画面可以在短时遮脸后接续同一个近口目标，使用取图时的口部位置
function singleMouth(frame){
 if(frame.metrics?.faceCount>1||frame.located&&frame.locations?.length!==1)return null
 return frame.location?.mouth||frame.metrics?.region?.mouth
}
function sameMouth(a,b,frame){
 if(!a||!b)return false
 const size=Math.min(a.size,b.size)
 if(!(size>0)||Math.max(a.size,b.size)>size*1.45)return false
 return Math.hypot(a.x-b.x,(a.y-b.y)*frame.h/frame.w)<=size*.60
}

// 每一个框都与取图时的人脸区域对应。两侧乘客以及没有驾驶员的画面不进入个人记录
export function driverFrame(result,metrics){
 let region=metrics?.valid?metrics.region:null
 let located=false,location=null
 if(!region&&metrics?.locate&&result.locations?.length){
  const faces=result.locations.filter(item=>item.p>=.75&&Number.isFinite(item.x)&&item.mouth)
  region=selectDriver(faces.map(item=>[{x:item.x}]))
  if(region){
   location=faces[region.index]
   region.mouth=location.mouth
   located=true
  }
 }
 const boxes=[],unassigned=[]
 const inside=b=>{
  const x=(b.x1+b.x2)/(2*result.w)
  if(!region||x<region.left||x>region.right)return false
  if(!metrics?.identityId||metrics.faceCount===1)return true
  // Multi-face mode: whole object belongs inside a separated region, plus local geometric evidence.
  if(!region.identitySeparated||b.x1/result.w<region.left||b.x2/result.w>region.right)return false
  if(b.en==='smoking'||b.en==='drinking')return nearMouth(b,result,region)
  if(b.en!=='phone'||!region.faceBox)return false
  const face=region.faceBox,y=(b.y1+b.y2)/(2*result.h)
  return Math.abs(x-face.x)<=face.w*.8&&Math.abs(y-face.y)<=face.h*.75
 }
 const area=b=>(b.x2-b.x1)*(b.y2-b.y1)
 for(const box of result.boxes){
  if(!inside(box)){unassigned.push(box);continue}
  const near=nearMouth(box,result,region)||box.en==='drinking'&&nearMouth(box,result,region,'wide')
  // 两个检测头指向同一处时，证据图采用更贴合容器的框，保留各自的实际置信度
  if(box.en==='drinking'&&result.candidates){
   const tight=result.candidates.find(b=>b.source==='head'&&b.en===box.en&&inside(b)&&
    area(b)<.8*area(box)&&conflicts(b,box)&&nearMouth(b,result,region,'paired')&&
    !result.boxes.some(other=>other.en==='phone'&&conflicts(other,b)))
   if(tight){boxes.push({...tight,near:true,primaryP:box.p});continue}
  }
  if(!located||near)boxes.push(near?{...box,near:true}:box)
  else unassigned.push(box)
 }
 if(region&&result.candidates){
  const candidates=result.candidates.filter(b=>nearMouth(b,result,region)).sort((a,b)=>b.p-a.p)
  for(const box of candidates){
   if(!inside(box))continue
   // 只有五点定位时口部范围较粗，极低分的贴脸物品不能单独作为杯底
   if(located&&box.source==='head'&&box.en==='drinking'&&box.p<.18)continue
   if(boxes.some(b=>b.en===box.en||['phone','smoking','drinking'].includes(b.en)&&conflicts(b,box)))continue
   // 同一帧中，两个检测头都给出近口候选且相互重叠时，记录为一次交叉复核
   const item={...box,candidate:true,near:true}
   if(box.en==='drinking'&&box.p>=.45){
    const other=candidates.find(b=>b.en===box.en&&b.source!==box.source&&inside(b)&&
     (b.source==='head'?b.p>=.45:b.p>=.36)&&conflicts(b,box)&&
     !result.boxes.some(phone=>phone.en==='phone'&&conflicts(phone,b)))
    if(other)item.corroborated=true
   }
   boxes.push(item)
  }
 }
 return {...result,boxes,unassigned,located,location}
}

// 首个可信的补充定位可能在暂时没有人脸的几帧之后返回，不能把等待时间误判成换人
export function driverVisible(frame,m,lastLoss,lastConflict,now){
 if(!frame||!m.valid&&!m.located||!frame.metrics.valid&&!frame.located)return false
 if(frame.at>lastLoss)return true
 return Boolean(frame.at>lastConflict&&now-frame.at<=350&&m.located&&frame.located&&
  !m.faceCount&&!frame.metrics.faceCount&&!m.maskConfirmed&&frame.locations?.length===1)
}

// 杯底朝向镜头时会短时遮住嘴部，只保留已通过中央归属和口部复核的帧
function drinkMotion(){
 const points=[]
 let continuous=false
 function pause(){continuous=false}
 function reset(){points.length=0;pause()}
 function observation(frame){
  const at=frame.at
  const box=frame.boxes.find(b=>b.en==='drinking'&&b.near)
  const region=frame.location||frame.metrics?.region
  // 多人同框时只接受中央驾驶员的完整口部定位，不接续遮挡或漏检之前的命中
  const multi=frame.metrics?.faceCount>1||frame.locations?.length>1
  if(multi&&(!frame.metrics?.valid||frame.located||Math.abs(region?.x-.5)>.10)){reset();return}
  const mouth=region?.mouth
  if(frame.boxes.some(b=>b.en==='phone'&&(!box||conflicts(b,box)))){reset();return}
  if(!mouth||!box||box.p<.16){pause();return}
  // 只保留中心位置和口部位置均接近的观测，切换座位后不能拼接
  const same=p=>Math.abs(p.center-region.x)<=.075&&
   Math.hypot(mouth.x-p.mouth.x,(mouth.y-p.mouth.y)*frame.h/frame.w)<=Math.min(mouth.size,p.mouth.size)*.80
  while(points.length&&(at-points[0].at>1600||!same(points[0])))points.shift()
  const prev=points.at(-1)
  if(prev){
   if(at<=prev.at)return
   if((multi||prev.multi)&&(!continuous||multi!==prev.multi||at-prev.at>360))reset()
   if(at-prev.at>700||!same(prev)||jumps(prev.box,box))reset()
  }
  const dt=continuous&&points.length&&at-prev.at<=360?at-prev.at:0
  points.push({at,index:frame.index,box,center:region.x,mouth,dt,multi})
  continuous=true
  for(let start=points.length-3;start>=0;start--){
   const list=points.slice(start)
   const first=list[0],span=at-first.at
   if(span<320)continue
   // 间断期间只计命中次数，不给累计时长增加缺失的区间
   let measured=0,clear=0,head=0,main=0,moderate=0,moved=false,highest=0
   for(const step of list){
    const b=step.box
    if(step!==first)measured+=step.dt
    if(b.p>=.52)clear++
    if(b.p>=.30)moderate++
    if(b.source==='head')head++
    if(!b.candidate)main++
    highest=Math.max(highest,b.p)
    // 消除头部平移造成的假位移，静止的手持物不能重复作为移动证据
    const dx=(b.x1+b.x2-box.x1-box.x2)/2-(step.mouth.x-mouth.x)*frame.w
    const dy=(b.y1+b.y2-box.y1-box.y2)/2-(step.mouth.y-mouth.y)*frame.h
    const delta=Math.hypot(dx,dy)
    if(delta>=Math.max(8,mouth.size*frame.w*.13))moved=true
   }
   // 旋转时框的中心可以基本不动，只比较同一专项头给出的投影宽度
   const widths=list.filter(p=>p.box.source==='head').map(p=>p.box.x2-p.box.x1)
   const changed=widths.length>=3&&Math.max(...widths)>=Math.max(Math.min(...widths)*1.2,Math.min(...widths)+10)
   if(measured<115||!(moved||changed))continue
   if(multi&&!list.some(p=>p.box.corroborated||p.box.primaryP))continue
   const strong=clear>=3&&(head>=1||main>=2)
   const close=span>=600&&list.length>=4&&head>=3&&moderate>=2&&highest>=.45
   if(strong||close)return {at:first.at,index:first.index,count:list.length,measured}
  }
 }
 return {observation,pause,reset}
}

export function createBehaviorTracker() {
 const tracks=new Map(),motion=drinkMotion()
 return {
  suspend(now){
   motion.pause()
   for(const [key,track] of tracks){
    // 请求仍可能在路上，550毫秒的间断以两次取图时刻为准，不能把网络往返时间加进去
    if(!track.box.near||!track.mouth||now-track.last>gapMs){tracks.delete(key);continue}
    // 中断期间不显示旧行为、不给持续时长加分，也不延续快速预警所需的连续命中
    track.paused=true;track.burst=track.pair=null
   }
  },
  update(frame,now,index){
   const added=[],upgraded=[]
   if(frame&&now-frame.at<=gapMs){
    const approach=motion.observation(frame)
    for(const [key,rule] of Object.entries(behaviorRules)){
     let track=tracks.get(key)
     if(track&&frame.at<=track.seen)continue
     if(track)track.seen=frame.at
     const box=frame.boxes.find(item=>item.en===key)
     if(track?.paused){
      if(!box?.near||frame.at-track.last>550||!sameMouth(track.mouth,singleMouth(frame),frame)){
       tracks.delete(key);track=null
      }else{
       track.paused=false;track.misses=Math.max(1,track.misses)
      }
     }
     if(!box){
      // 小目标短时转向镜头允许连续漏检两帧，漏检前后不累计时长
      if(track)track.burst=track.pair=null
      if(track&&++track.misses>=(rule.near&&track.nearHits?3:2))tracks.delete(key)
      continue
     }
     if(!track||frame.at-track.last>gapMs||jumps(track.box,box)){
      track={start:frame.at,last:frame.at,seen:frame.at,index:frame.index??index,hitsMs:0,misses:0,
       nearHits:0,nearMs:0,strong:0}
      tracks.set(key,track)
     }else if(!track.misses)track.hitsMs+=frame.at-track.last
     if(box.near){
      if(track.nearHits&&!track.misses)track.nearMs+=frame.at-track.last
      track.nearHits++
     }else{
      track.nearHits=0;track.nearMs=0
     }
     track.mouth=box.near?singleMouth(frame):null
     // 端面可能只短暂清晰。连续多帧的专项高分框才可以提前触发，普通候选沿用较长的观察窗
     const fast=rule.burst
     // 同一杯子在两路检测之间切换时，较强的原模型框可以接续，仍须至少两帧专项确认
     const drink=key==='drinking'&&box.p>=.60
     if(fast&&box.near&&(box.source==='head'&&box.p>=fast.min||drink)){
      if(!track.burst||frame.at-track.last>360)track.burst={at:frame.at,hits:0,clear:0,head:0}
      track.burst.hits++
      if(box.source==='head')track.burst.head++
      if(box.p>=fast.clear)track.burst.clear++
     }else track.burst=null
     if(key==='drinking'&&box.near&&box.p>=.30){
      if(!track.pair||frame.at-track.last>360)track.pair={at:frame.at,hits:0,both:0}
      track.pair.hits++
      if(box.corroborated||box.primaryP&&box.p>=.45)track.pair.both++
     }else track.pair=null
     if(!box.candidate)track.strong++
     track.misses=0;track.last=frame.at;track.box=box
     const stable=track.hitsMs>=(frame.at-track.start)*.55
     const nearby=box.near&&track.nearHits>=3&&track.nearMs>=rule.near&&track.strong>=2
     const repeated=box.near&&track.nearHits>=4&&track.nearMs>=rule.weak
     const original=!box.candidate&&track.hitsMs>=rule.warning&&track.strong>=2
     const brief=track.burst&&track.burst.hits>=fast.hits&&track.burst.head>=2&&
      track.burst.clear>=fast.hits-1&&frame.at-track.burst.at>=fast.ms
     const paired=track.pair&&track.pair.hits>=4&&track.pair.both>=2&&frame.at-track.pair.at>=500
     const joint=key==='drinking'&&!track.event&&!original&&!brief&&!paired&&!(stable&&(nearby||repeated))&&approach
     if(joint){
      track.hitsMs=Math.max(track.hitsMs,joint.measured)
      if(track.start>joint.at){track.start=joint.at;track.index=joint.index??track.index}
     }
     if(!track.event&&!joint&&!original&&!brief&&!paired&&(!stable||!nearby&&!repeated))continue
     if(key==='drinking')motion.reset()
     if(box.candidate)box.confirmed=true
     const high=rule.high!=null&&track.hitsMs>=rule.high&&(!box.candidate||track.strong>=2)
     const point=frame.index??index
     const first=!track.event
     const upgrade=!first&&high&&track.event.severity!=='高风险'
     if(first){
      track.event={name:rule.name,at:track.start,index:track.index,alert:true,detector:'YOLO',
       triggerAt:frame.at,triggerIndex:point,severity:high?'高风险':'预警'}
      added.push(track.event)
     }else if(upgrade){
      upgradeEvent(track.event,frame.at,point)
      upgraded.push(track.event)
     }
     const e=track.event
     e.lastAt=frame.at;e.len=track.hitsMs/100;e.endIndex=point
     if(first||upgrade){
      // 固定触发或升级帧的置信度与指标，末次命中只延长持续时间
      e.confidence=box.p
      e.box={...box,w:frame.w,h:frame.h}
      const source=box.primaryP?'原模型与补充检测头共同检出，':box.source==='head'?'补充检测头':box.candidate?'原模型低置信度候选':'原模型'
      e.reason=rule.name+(upgrade?'升级':'触发')+'时累计检出'+(track.hitsMs/1000).toFixed(1)+'秒，'+source+
       (joint?'复核了'+joint.count+'次近口移动，':'')+
       (paired?'多帧两路检测框重合，':'')+(frame.located?'经补充人脸定位和口部复核，':box.near?'经口部位置与多帧复核，':'，')+
       (box.primaryP?'行为框置信度'+Math.round(box.primaryP*100)+'%，容器框置信度':'YOLO置信度')+Math.round(box.p*100)+'%'
      e.metrics={...frame.metrics,at:frame.at,level:e.severity,behavior:box.cn||rule.name,
       yoloObserved:true,distraction:Math.max(frame.metrics?.distraction??0,high ? .9 : .65)}
     }
    }
   }
   for(const [key,track] of tracks)if(now-track.last>gapMs)tracks.delete(key)
   const active=[]
   for(const track of tracks.values())if(track.event&&!track.misses&&!track.paused)active.push(track.event)
   return {added,upgraded,active}
  },
  reset(){tracks.clear();motion.reset()}
 }
}

// 口罩只在同一驾驶员的位置范围内生效。杯底可能覆盖口鼻，保留已通过口部复核的行为
function centralFace(frame){
 const faces=frame.covers?.filter(b=>b.p>=.70&&b.w>.04&&b.h>.06)
 if(!faces?.length||frame.boxes.some(b=>b.en==='drinking'||b.en==='smoking'))return null
 const region=selectDriver(faces.map(b=>[{x:b.x}]))
 const box=region&&faces[region.index]
 return matchesCover(box,frame.metrics)?box:null
}

export function driverCover(frame){
 const box=centralFace(frame)
 // 下倾和仰视可能让鼻尖附近出现阴影，仍有面部关键点时采用更严格的阈值
 const threshold=frame.metrics.region||frame.metrics.faceCount ? .96 : .90
 return box?.covered&&box.p>=threshold ? box : null
}

// 没有关键点时可以用中央口罩框确认遮挡，有关键点时还要核对嘴部位置
export function matchesCover(box,m){
 if(!box||m.eyeBlocked||m.issue?.startsWith('摄像头'))return false
 if(!m.region)return Boolean(!m.faceCount||m.locate||m.maskConfirmed)
 const {x,mouth}=m.region
 return Math.abs(x-box.x)<box.w*.42&&(!mouth||
  Math.abs(mouth.x-box.x)<box.w*.59&&Math.abs(mouth.y-box.y)<box.h*.68)
}

export function createYoloClient() {
 const input=document.createElement('canvas')
 const capture=input.getContext('2d')
 const controller=new AbortController()
 const times=[]
 let lastCheck=-Infinity,mask=null,clearFace=null,coverReady=true
 let pending=false,nextAt=0,fresh=null,latest=null,connection='正在连接',sent=0,latency=null
 return {
  get connection(){
   if(pending&&Date.now()-sent>gapMs)return '响应过慢'
   if(latest&&Date.now()-latest.at>gapMs)return '响应过慢'
   return connection
  },
  get latency(){return latency},
  get rate(){
   if(times.length<2||Date.now()-times.at(-1)>gapMs)return 0
   return (times.length-1)*1000/Math.max(1,times.at(-1)-times[0])
  },
  get latest(){return latest&&Date.now()-latest.at<=gapMs?latest:null},
  take(){const frame=fresh;fresh=null;return frame&&Date.now()-frame.at<=gapMs?frame:null},
  get coverReady(){return coverReady},
  get clearFace(){return clearFace&&Date.now()-clearFace.at<=800?clearFace:null},
  covered(m,now){
   return Boolean(mask&&now-mask.at<=800&&matchesCover(mask,m))
  },
  sample(video,at,index,previous){
   if(pending||at<nextAt||!video.videoWidth)return
   pending=true;sent=at;nextAt=at+intervalMs
   const width=Math.min(video.videoWidth,640)
   const height=Math.max(1,Math.round(video.videoHeight*width/video.videoWidth))
   if(input.width!==width||input.height!==height){input.width=width;input.height=height}
   capture.drawImage(video,0,0,input.width,input.height)
   // 先发出本帧请求，浏览器在等待期间处理同一帧人脸。上一帧只用于决定是否预取补充位置
   const metrics={},probe=at-lastCheck>=280
   const headers={}
   // 杯底靠近时可能突然遮住正脸，提前请求下一次定位，不复用上一帧的口部坐标
   const near=latest&&at-latest.at<=550&&latest.boxes.some(b=>b.near)
   if(!previous.valid||probe||near)headers['X-DMS-Locate']='1'
   if(probe){headers['X-DMS-Cover']='1';lastCheck=at}
   submit()
   return metrics

   async function submit(){
    try{
     // 直接提交JPEG，不等待下一次画布回调。旧版浏览器使用标准atob解码
     const encoded=input.toDataURL('image/jpeg',.82).split(',')[1]
     const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(encoded):Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
     const jpeg=new Blob([bytes],{type:'image/jpeg'})
     const response=await fetch('/api/dms/yolo/detect',{method:'POST',headers,body:jpeg,signal:controller.signal})
     if(!response.ok)throw Error('推理服务不可用')
     const result=await response.json()
     if(controller.signal.aborted)return
     if(!Array.isArray(result.boxes)||!(result.w>0)||!(result.h>0)||result.weights!=='inc')throw Error('检测结果或权重不匹配')
     const received=Date.now()
     latency=received-at
     if(latency>gapMs){
      latest=fresh=mask=clearFace=null;connection='响应过慢';times.length=0
      return
     }
     times.push(received)
     while(times[0]<received-3000)times.shift()
     latest=fresh=driverFrame({...result,at,index,jpeg,metrics},metrics)
     if(probe){
      coverReady=result.coverReady!==false
      const face=centralFace(fresh)
      clearFace=face&&!face.covered&&face.p>=.82?{...face,at}:null
      const box=driverCover(fresh)
      mask=box?{...box,at}:null
     }
     connection='已连接'
    }catch{
     latest=fresh=mask=clearFace=null;connection='不可用';times.length=0;latency=null
     nextAt=Date.now()+1000
    }finally{pending=false}
   }
  },
  close(){controller.abort();latest=fresh=mask=clearFace=null}
 }
}

export function drawYolo(ctx, frame) {
  if (!frame) return
  const sx = ctx.canvas.width / frame.w, sy = ctx.canvas.height / frame.h
  ctx.save()
  ctx.font = 'bold 16px system-ui, sans-serif'
  ctx.lineWidth = 2
  for (const b of frame.boxes) {
    const pending=b.candidate&&!b.confirmed
    const x = b.x1 * sx, y = b.y1 * sy, label = `${b.cn}${pending?'待复核':''} ${Math.round(b.p * 100)}%`
    ctx.strokeStyle = ctx.fillStyle = b.en === 'seatbelt' ? '#54efba' : '#ff985a'
    ctx.strokeRect(x, y, (b.x2 - b.x1) * sx, (b.y2 - b.y1) * sy)
    const labelY = Math.max(0, y - 23)
    ctx.fillRect(x, labelY, ctx.measureText(label).width + 10, 23)
    ctx.fillStyle = '#182033'
    ctx.fillText(label, x + 5, labelY + 17)
  }
  ctx.restore()
}

export async function yoloEvidence(frame) {
  const image = await createImageBitmap(frame.jpeg)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = image.width; canvas.height = image.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    drawYolo(ctx, frame)
    return canvas.toDataURL('image/jpeg', .75)
  } finally { image.close() }
}
