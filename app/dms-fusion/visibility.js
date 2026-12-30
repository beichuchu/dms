// 把镜头可见性、人脸在位和眼部遮挡分开判断，监测异常独立于个人行为
const full='摄像头被完全遮挡',partial='摄像头被部分遮挡'
const absent='人脸不在摄像头范围内',covered='人脸被遮挡'
const hair='头发遮挡眼睛',eyes='眼部被遮挡'
const unavailable='人脸关键点不可用'
export const visibilityRules={
 [full]:[800,3000,'画面大面积失去细节，请检查镜头、视频输入和照明'],
 [partial]:[1200,5000,'局部持续缺少细节，疑似镜头遮挡，请检查取景区和光照'],
 [absent]:[2000,4500,'持续两秒未检测到可用人脸，请检查座位和取景范围'],
 ['侧脸观察受限']:[2000,4500,'持续两秒无法可靠观察面部或头姿；可能由极端转头、仰头或取景角度造成，请恢复可识别姿态。不代表驾驶员实际离开座位'] ,
 [covered]:[1000,4000,'面部关键区域不可见，请检查口鼻和眼周是否被遮挡'],
 ['驾驶员身份未确认']:[2000,Infinity,'画面持续出现单一人脸但未能可靠确认锁定驾驶员，请确认当前驾驶员身份；不归属个人驾驶行为'],
 ['驾驶员身份观察受限']:[2000,4500,'持续可见人脸但身份或头姿观测受限，请恢复可验证姿态；个人监控暂不判定'],
 [unavailable]:[1300,4500,'已定位到中央人脸，但无法持续跟踪关键点，请检查距离、角度和遮挡'],
 [hair]:[850,4000,'头发与眼周持续重叠，眼部指标无法可靠判断'],
 [eyes]:[900,4000,'眼周持续被其他部位覆盖，请检查眼睛是否清晰可见']
}
export const visibilityTypes=Object.keys(visibilityRules)
export function isQualityAlert(event){return event?.detector==='监测质量'&&visibilityTypes.includes(event.name)}
// Quality checks operate on the camera/session even when the driver is not verified.
// Never turn another person's face into a claimed driver feature or unsafe behavior.
// A clear single face with uncertain/different identity warrants a session supervision reminder,
// not a claim that somebody else drove. Unknown profiles must be frontal enough to avoid mistaking turns.
// Mixed unresolved side/ambiguous/frontal frames are one supervision episode. A dedicated
// mismatch requires 2s in its own class; otherwise 2s unresolved yields the general warning.
export function identityObservationState(){
 const limited='驾驶员身份观察受限',mismatch='驾驶员身份未确认'
 let since=null,kind=null,kindSince=null,last=null,latched=null
 function reset(){since=kindSince=last=null;kind=latched=null}
 return {reset,update(issue,at,immediate=false){
  if(![limited,mismatch].includes(issue)||!Number.isFinite(at)){reset();return {issue:null,ready:false}}
  if(last!==null&&(at<=last||at-last>750))reset()
  if(since===null)since=at
  if(kind!==issue){kind=issue;kindSince=at}
  last=at
  if(!latched&&immediate&&issue===limited)latched=limited
  if(!latched&&at-since>=2000)latched=kind===mismatch&&at-kindSince>=2000?mismatch:limited
  return {issue:latched||issue,ready:!!latched}
 }}
}
export function identityWarningEligible(status,locked,observation,view){
 const box=view?.region?.faceBox
 if(observation?.count!==1||!view?.valid||view.faceCount!==1||view.issue||view.faceBlocked||view.eyeBlocked||!box||![view.yaw,view.pitch,view.roll].every(Number.isFinite))return false
 if(status?.kind==='match')return status.id!==locked
 return status?.kind==='unknown'&&Math.abs(view.yaw)<=20&&Math.abs(view.pitch)<=18&&Math.abs(view.roll)<=20
}
// A visible but unobservable profile is not driver absence or a personal risk. It receives
// its own spoken pose-limited reminder after the quality dwell, distinct from actual absence.
export function poseObservationFallback(view,obs,status,locked,conflict=false){
 if(conflict||status?.kind==='multiple'||status?.kind==='ambiguous'||status?.kind==='match'&&status.id!==locked||obs?.count>1||view?.faceCount>1)return false
 if(view?.faceBlocked||view?.eyeBlocked||view?.issue&&![absent,unavailable].includes(view.issue))return false
 if(view?.valid&&[view.yaw,view.pitch,view.roll].every(Number.isFinite))return false
 return hasCentralPresence(view)||obs?.count===1
}
export function pausedQuality(quality,observation,matched,timely=true){
 const issue=quality?.issue,global=issue===full||issue===partial
 const absentOrCovered=observation?.count===0&&(issue===absent||issue===covered)
 const canUse=timely&&(global||absentOrCovered||matched&&visibilityTypes.includes(issue))
 return {valid:false,identityPaused:true,behavior:'身份未确认 · 个人监控暂停',issue:canUse?issue:null,
  faceCount:Number.isInteger(observation?.count)?observation.count:undefined,segmentation:quality?.segmentation,
  maskAt:canUse?quality?.maskAt:null,eyeBlocked:canUse&&(issue===hair||issue===eyes),faceBlocked:canUse&&(issue===full||issue===covered)}
}
// 同时限制取帧到当前的总间隔和结果返回后的可用期。切换画面时丢弃尚未处理完的上一幅图
export function recentMask(at,captured,received,source,current){
 if(at-captured>=1800||at-received>=900||!source||!current)return false
 let changed=0,center=0
 for(let i=0;i<source.length;i++){
  if(Math.abs(source[i].mean-current[i].mean)<38)continue
  changed++
  const column=i%12,row=Math.floor(i/12)
  if(column>=4&&column<=7&&row>=1&&row<=5)center++
 }
 return changed<23&&center<9
}

// 以固定网格检查曝光、纹理和遮挡边缘，不把单独一块暗色背景当成整幅遮挡
export function inspectScene(data,width,height,reference=null){
 const cols=12,rows=8,cells=[],size=cols*rows
 let total=0,squared=0,dark=0,light=0,flat=0,changed=0,smooth=0
 const gray=p=>(77*data[p]+150*data[p+1]+29*data[p+2])>>8
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
  const x0=Math.floor(i*width/cols),x1=Math.floor((i+1)*width/cols)
  const y0=Math.floor(j*height/rows),y1=Math.floor((j+1)*height/rows)
  let sum=0,sq=0,n=0,gradient=0,edges=0,red=0,warm=0
  for(let y=y0;y<y1;y+=2)for(let x=x0;x<x1;x+=2){
   const p=(y*width+x)*4
   const b=gray(p)
   // 指尖贴近镜头时可能透光，明暗渐变仍在，但相邻像素间几乎没有清晰边缘
   const dx=x+1<width?Math.abs(gray(p+4)-b):0
   const dy=y+1<height?Math.abs(gray(p+width*4)-b):0
   gradient+=dx+dy
   if(dx>11||dy>11)edges++
   if(data[p]>55&&data[p]>1.6*Math.max(data[p+1],data[p+2]))red++
   if(data[p]>48&&data[p]>1.12*data[p+1]&&data[p]>1.18*data[p+2])warm++
   sum+=b;sq+=b*b;n++
  }
  const mean=sum/n,sd=Math.sqrt(Math.max(0,sq/n-mean*mean))
  const previous=reference?.[cells.length]
  const soft=gradient<3.8*n&&edges<.018*n
  const lost=previous&&(sd<4||soft&&!previous.soft)&&previous.sd>9&&Math.abs(mean-previous.mean)>24
  const finger=soft&&red>=.90*n
  const warmSoft=warm>=.70*n&&gradient<5.2*n&&edges<.04*n&&sd<23
  const warmChanged=!!previous&&warmSoft&&!previous.warmSoft&&previous.sd>8&&(Math.abs(mean-previous.mean)>13||!previous.soft)
  const extreme=(mean<9||mean>249)&&sd<4||finger
  if(mean<16)dark++
  if(mean>242)light++
  if(sd<3)flat++
  if(soft)smooth++
  if(lost)changed++
  cells.push({mean,sd,extreme,lost,soft,finger,warmSoft,warmChanged})
  total+=mean;squared+=sq/n
 }
 const contrast=Math.sqrt(Math.max(0,squared/size-(total/size)**2))
 if(dark>=size*.91||light>=size*.94||contrast<4||flat>=size*.94&&contrast<12||smooth>=size*.965){
  return {issue:full,cells}
 }
 // 统计四个方向上从边缘伸入画面的连续遮挡，排除上下或左右对称的黑边
 function strip(vertical,reverse,uniform=false){
  const depth=vertical?cols:rows,length=vertical?rows:cols
  let layers=0,base=null
  for(let d=0;d<depth;d++){
   let hits=0
   for(let p=0;p<length;p++){
    const k=reverse?depth-d-1:d
    const cell=cells[vertical?p*cols+k:k*cols+p]
    if(uniform){
     if(cell.sd>=1.5)continue
     base??=cell.mean
     if(Math.abs(cell.mean-base)<4)hits++
    }else if(cell.extreme||cell.lost)hits++
   }
   if(hits<length*(uniform?.88:.74))break
   layers++
  }
  return layers
 }
 const l=strip(true,false),r=strip(true,true),t=strip(false,false),b=strip(false,true)
 const edge=Math.max(l,r)>=2&&Math.abs(l-r)>=2||Math.max(t,b)>=2&&Math.abs(t-b)>=2
 // 启动前已有灰色挡片时没有可比较的上一帧，要求整条外缘颜色稳定，且在同一位置出现清晰分界
 function solidEdge(vertical){
  const front=strip(vertical,false,true),back=strip(vertical,true,true)
  if(Math.abs(front-back)<2)return false
  const depth=vertical?width:height,length=vertical?height:width
  const unit=depth/(vertical?cols:rows),layers=Math.max(front,back)
  const pos=(d,p)=>{
   const k=back>front?depth-d-1:d
   return (vertical?p*width+k:k*width+p)*4
  }
  const end=Math.min(depth-3,Math.ceil((layers+1)*unit))
  for(let d=Math.max(3,Math.floor(layers*unit)-2);d<end;d++){
   let lines=0,hits=0
   for(let p=1;p<length;p+=4){
    const a=gray(pos(d-2,p))
    if(Math.abs(a-gray(pos(d-3,p)))<4&&Math.abs(a-gray(pos(d+2,p)))>=20)hits++
    lines++
   }
   if(hits>=lines*.68)return true
  }
  return false
 }
 if(edge||flat>=16&&(solidEdge(true)||solidEdge(false)))return {issue:partial,cells}
 // 斜向挡片或伸入镜头的指尖未必覆盖整条边，要求连续3×3网格内具有相同的遮挡特征
 if(flat+smooth>=9){
  for(let y=1;y<rows-1;y++)for(let x=1;x<cols-1;x++){
   const i=y*cols+x,core=cells[i]
   // 暗色内饰与高亮窗景常有成片低对比度区域，保留接近纯黑和纯白的挡片
   const lowContrast=core.mean>=7&&core.mean<36||core.mean>222&&core.mean<250
   if(!core.finger&&(core.sd>=2.2||lowContrast))continue
   const similar=k=>core.finger?cells[k].finger:cells[k].sd<2.2&&Math.abs(cells[k].mean-core.mean)<1.8
   let filled=true
   for(let j=i-cols;j<=i+cols;j+=cols){
    if(!similar(j-1)||!similar(j)||!similar(j+1)){filled=false;break}
   }
   if(!filled)continue
   // 水平和垂直方向均须存在边界，单方向贯穿画面的黑边仍交给条带规则处理
   const horizontal=!similar(y*cols)||!similar(y*cols+cols-1)
   const vertical=!similar(x)||!similar(x+(rows-1)*cols)
   if(horizontal&&vertical)return {issue:partial,cells}
  }
 }
 // 小片分散的背景变化不算挡住镜头，新增的大块无纹理区域还须有连续空间范围
 let adjacent=0
 if(changed>=size*.14&&Math.max(flat,smooth)>=size*.18){
  for(let y=0;y<rows-1;y++)for(let x=0;x<cols-1;x++){
   const k=y*cols+x
   const block=[cells[k],cells[k+1],cells[k+cols],cells[k+cols+1]]
   if(block.every(cell=>cell.lost&&Math.abs(cell.mean-cells[k].mean)<14))adjacent++
  }
 }
 // A near-lens fingertip may be pink/orange rather than strongly red, and can be narrow.
 // Require a connected low-detail warm region plus newly lost baseline texture. Small warm
 // faces, static walls, and isolated color changes alone do not qualify.
 if(reference){
  const visited=new Set()
  for(let i=0;i<size;i++){
   if(visited.has(i)||!cells[i].warmSoft)continue
   const stack=[i];visited.add(i);let count=0,changes=0,edgeTouch=false,centerTouch=false
   while(stack.length){
    const k=stack.pop(),x=k%cols,y=Math.floor(k/cols);count++;changes+=+cells[k].warmChanged
    edgeTouch||=x===0||x===cols-1||y===0||y===rows-1
    centerTouch||=x>=4&&x<=7&&y>=2&&y<=5
    for(const q of [x>0?k-1:-1,x<cols-1?k+1:-1,y>0?k-cols:-1,y<rows-1?k+cols:-1])if(q>=0&&!visited.has(q)&&cells[q].warmSoft){visited.add(q);stack.push(q)}
   }
   if((edgeTouch&&count>=4&&changes>=3)||(centerTouch&&count>=6&&changes>=4))return {issue:partial,cells}
  }
 }
 const loss=adjacent>=5
 return {issue:loss?partial:null,cells}
}

// 对齐眼角连线，在随头部转动的狭长区域内计算发丝、皮肤和其他物体的占比
export function maskEvidence(classes,width,height,shape){
 const at=(x,y)=>classes[Math.floor(y)*width+Math.floor(x)]
 function eye(a,b){
  const dx=(b.x-a.x)*width,dy=(b.y-a.y)*height
  let n=0,h=0,obstacle=0,inner=0,lower=0,handHits=0,handCore=0,coreN=0
  for(let i=1;i<16;i++)for(let j=-3;j<=3;j++){
   const x=a.x*width+i*dx/16-j*dy/15,y=a.y*height+i*dy/16+j*dx/15
   if(x<0||x>=width||y<0||y>=height)continue
   const k=at(x,y)
   n++
   if(k===1){
    h++
    if(i>=4&&i<=12)inner++
    if(j>=0)lower++
   }
   if(k===2||k===4)obstacle++
   if(k===2)handHits++;if(i>=5&&i<=11&&Math.abs(j)<=1){coreN++;if(k===2)handCore++}
  }
  // 只擦到眼角上方的刘海不提醒。较细的发丝需要伸入眼睛中段或越过眼角连线
  const fringe=n===105&&Math.hypot(dx,dy)>=8&&h>=11&&(inner>=6||lower>=5)
  return {hair:h/Math.max(1,n),blocked:obstacle/Math.max(1,n),fringe,hand:handHits/Math.max(1,n),handCore:handCore/Math.max(1,coreN)}
 }
 const left=shape?.left?eye(...shape.left):null,right=shape?.right?eye(...shape.right):null
 let sk=0,h=0,hand=0,cloth=0,n=0
 const center=shape?.x??.5,cy=shape?.y??.4
 const rx=shape?.rx??.19,ry=shape?.ry??.25
 for(let y=Math.max(0,Math.floor((cy-ry)*height));y<Math.min(height,(cy+ry)*height);y+=2){
  for(let x=Math.max(0,Math.floor((center-rx)*width));x<Math.min(width,(center+rx)*width);x+=2){
   const k=at(x,y)
   n++
   if(k===1)h++
   else if(k===2)hand++
   else if(k===3)sk++
   else if(k===4)cloth++
  }
 }
 const area=Math.max(1,n)
 // 较远或明显侧转时，单个像素和太阳穴的头发容易被当成眼部遮挡
 let fringe=false
 if(left?.fringe||right?.fringe){
  const a=shape.left?.[0],b=shape.right?.[1]
  const span=a&&b?Math.hypot((b.x-a.x)*width,(b.y-a.y)*height):0
  fringe=span>=26&&Math.abs(center-(a.x+b.x)/2)*width<=span*.16
 }
 const handPatch=(px,py,sx,sy,includeCloth=false)=>{
  if(![px,py,sx,sy].every(Number.isFinite))return 0
  let hit=0,total=0
  for(let y=Math.max(0,Math.floor((py-sy)*height));y<Math.min(height,(py+sy)*height);y++)
   for(let x=Math.max(0,Math.floor((px-sx)*width));x<Math.min(width,(px+sx)*width);x++){total++;if(at(x,y)===2||includeCloth&&at(x,y)===4)hit++}
  return total>=8?hit/total:0
 }
 const eyeFinger=[left,right].some(v=>v&&v.hand>=.18&&v.handCore>=.48)
 const noseHand=shape?handPatch(shape.x,shape.y+ry*.18,rx*.23,ry*.13):0
 const mouthHand=shape?.mouth?handPatch(shape.mouth.x,shape.mouth.y,rx*.23,ry*.10):0
 const noseObstacle=shape?handPatch(shape.x,shape.y+ry*.18,rx*.23,ry*.13,true):0,mouthObstacle=shape?.mouth?handPatch(shape.mouth.x,shape.mouth.y,rx*.23,ry*.10,true):0
 return {face:sk/area,head:h/area,hand:hand/area,cloth:cloth/area,
  hair:Math.max(left?.hair||0,right?.hair||0),eyeCover:Math.max(left?.blocked||0,right?.blocked||0),fringe,eyeFinger,noseHand,mouthHand,noseObstacle,mouthObstacle}
}

// 跟踪器在眼鼻完全被挡住时仍可能补出关键点，用原图局部纹理核验
export function featureCover(pixels,width,height,shape){
 if(!shape||shape.rx*width<11)return null
 function flat(x,y,rx,ry){
  let n=0,low=255,high=0
  const left=Math.max(0,Math.floor((x-rx)*width)),top=Math.max(0,Math.floor((y-ry)*height))
  for(let j=top;j<Math.min(height,(y+ry)*height);j++)for(let i=left;i<Math.min(width,(x+rx)*width);i++){
   const k=(j*width+i)*4,value=(pixels[k]+2*pixels[k+1]+pixels[k+2])/4
   low=Math.min(low,value);high=Math.max(high,value);n++
  }
  return n>=10&&high-low<=10
 }
 const {x,y,rx,ry}=shape
 const blankEye=([a,b])=>flat((a.x+b.x)/2,(a.y+b.y)/2,rx*.16,ry*.09)
 const left=blankEye(shape.left),right=blankEye(shape.right)
 const nose=flat(x,y+ry*.18,rx*.32,ry*.16)
 const lips=flat(shape.mouth.x,shape.mouth.y,rx*.32,ry*.10)
 if((left&&right&&nose)||(nose&&lips))return covered
 if(left||right)return eyes
 return null
}

// Presence-only evidence from a fresh central segmentation. It can prevent a false "left frame"
// warning but never authorizes identity, head pose, eye gaze, or personal statistics.
export function centralPresence(mask,knownShape=false){
 if(!mask)return false
 return Number(mask.face)>=.08||Number(mask.head)>=(knownShape?.17:.24)&&Number(mask.hand??0)<.2
}
export function hasCentralPresence(view){return !!(view&&(view.faceCount>0||view.presenceHint===true))}
export function profilePose(pose){return !!(pose&&[pose.yaw,pose.pitch].every(Number.isFinite)&&(Math.abs(pose.yaw)>=38||Math.abs(pose.pitch)>=30))}
export function classifyView(scene,mask,found,faceCount,texture=null,pose=null){
 if(scene===full)return full
 if(scene===partial)return partial
 // Extreme profile naturally hides the far eye and displaces facial keypoint patches. When
 // fresh central segmentation corroborates a visible face/head, do not convert this geometry
 // into a full-face obstruction. A real hand over key areas, or simultaneous nose/mouth
 // obstacle coverage, still rejects pose; lens full/partial already took priority above.
 // A fresh, genuine extreme-pose matrix plus central landmarks is not evidence of a physical
 // obstruction merely because the far eye/nose patch is flat. With no fresh segmentation,
 // keep pose only (eyes/mouth unavailable) and wait for positive obstruction evidence.
 if(found&&faceCount===1&&profilePose(pose)&&!mask)return null
 if(found&&profilePose(pose)&&mask){
  if(mask.hand>=.04&&(mask.noseHand>=.55||mask.mouthHand>=.55))return covered
  if(mask.noseObstacle>=.55&&mask.mouthObstacle>=.55&&(mask.hand??0)+(mask.cloth??0)>=.12)return covered
  if(mask.eyeFinger)return eyes
  if(mask.face>=.08||mask.head>=.17&&mask.face>=.025&&mask.hand<.12)return null
 }
 if(found&&(mask?.hair>=.37||mask?.hairRecent))return hair
 if(texture===covered)return covered
 if(!found&&faceCount)return absent
 if(mask){
  if(found&&(mask.eyeCover>=.48||mask.eyeFinger))return eyes
  if(found&&mask.hand>=.04&&(mask.noseHand>=.55||mask.mouthHand>=.55))return covered
  if(found&&mask.face<.37&&mask.hand+mask.cloth>.45)return covered
  if(found&&mask.fringeConfirmed)return hair
  if(!found&&((mask.head>.075&&mask.face+mask.hand+mask.cloth>.05)||mask.face>.11||mask.hand>.23))return covered
 }
 return found?texture:absent
}

// 只有中央人脸的补充位置可信、又缺少完整关键点时，才用双眼中心复核最近一次分割结果
export function locatedView(issue,location,data){
 if(issue!==absent&&issue!==covered)return issue
 const fallback=issue===absent?unavailable:issue
 if(!data||location?.eyes?.length!==2||!location.mouth)return fallback
 const {classes,width,height}=data,{x,mouth}=location,[a,b]=location.eyes
 const dx=b.x-a.x,dy=b.y-a.y,unit=mouth.size*width
 const span=Math.hypot(dx*width,dy*height)
 // 补充定位没有眼角信息，按眼间距估计区域。侧脸的两眼投影过近时不用它判断遮眼
 const eye=p=>[{x:p.x-dx*.22,y:p.y-dy*.22},{x:p.x+dx*.22,y:p.y+dy*.22}]
 const shape={left:eye(a),right:eye(b),x,y:(a.y+b.y+mouth.y)/3,rx:unit*.46/width,ry:unit*.49/height}
 const mask=maskEvidence(classes,width,height,shape)
 if(span>=Math.max(8,unit*.32)){
  if(mask.hair>=.60)return hair
  if(mask.eyeCover>=.65)return eyes
 }
 if(mask.face<.42&&mask.hand+mask.cloth>.45)return covered
 // 只有跟踪失败、脸部仍清晰的情况下，不把车厢背景或肩膀误判为遮脸
 if(mask.face>=.5&&mask.hand+mask.cloth<.26)return unavailable
 return fallback
}

// 大角度侧转或仰头时，预设中心区域可能落到衣领。仅用检测框内的实际遮挡证据复核
export function reviewProfile(issue,box,data){
 if(!box||!data||issue!==covered&&issue!==absent)return issue
 const {x,y,w,h}=box
 const area=maskEvidence(data.classes,data.width,data.height,{x,y,rx:w*.33,ry:h*.34})
 if(area.face>.52&&area.hand+area.cloth<.20)return unavailable
 return issue
}

// 每次启动创建独立队列；只允许一个未完成的分割请求，丢弃停帧前的迟到结果
export function createVisibility(){
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})
 let worker,ready=false,busy=false,failed=false,closed=false,device
 let baseline=null,scene=null,texture=null,mask=null,lastMask=-Infinity,lastScene=-Infinity,lastSubmit=-Infinity
 let face=null,lastFace=-Infinity,pending=null,resetAt=-Infinity,lastHair=-Infinity,labels=null
 let capturedCells=null,cells=null,received=-Infinity,usable=false
 let connected
 const prepared=new Promise(resolve=>{connected=resolve})
 function disable(){
  failed=true;ready=false;mask=labels=null;pending=null;worker?.terminate()
  connected()
 }
 try{
  worker=new Worker(new URL('./segment-worker.js',import.meta.url))
  worker.onerror=disable
  worker.onmessage=({data})=>{
   if(closed)return
   if(data.error){console.warn('遮挡分割不可用',data.error);disable();return}
   if(data.ready){ready=true;connected();return}
   busy=false
   device=data.backend==='gpu'?'GPU':'CPU'
   if(data.at<=resetAt||!pending||pending.at!==data.at)return
   received=performance.now()
   capturedCells=pending.cells
   if(!recentMask(received,data.at,received,capturedCells,cells)){
    pending=mask=labels=null;lastHair=-Infinity
    return
   }
   labels=pending.missing?data:null
   const prior=mask
   mask=maskEvidence(data.classes,data.width,data.height,pending.shape)
   // 轻度遮眼必须在至少三张独立分割图中持续出现，切换场景或丢失眼睛时重新累计
   if(mask.fringe&&pending.tracked){
    const nearby=prior?.fringeStart!=null&&data.at-lastMask<=650
    mask.fringeStart=nearby?prior.fringeStart:data.at
    mask.fringeCount=nearby?prior.fringeCount+1:1
    mask.fringeConfirmed=mask.fringeCount>=3&&data.at-mask.fringeStart>=420
   }
   // 允许一次瞬时分割波动，避免同一段遮挡反复触发。新画面持续清晰时及时恢复
   if(mask.hair>=.37)lastHair=data.at
   else if(mask.face>.80&&mask.hair<.05)lastHair=-Infinity
   else if(pending.shape&&data.at-lastHair<430)mask.hairRecent=true
   lastMask=data.at;pending=null
  }
 }catch{disable()}
 return {
  prepared,
  get device(){return failed?null:device},
  inspect(video,points,faceCount,at,pose=null){
   if(points){
    const p=i=>({x:points[i].x,y:points[i].y})
    face={left:[p(33),p(133)],right:[p(362),p(263)],mouth:p(13),x:points[1].x,
     y:(points[10].y+points[152].y)/2,rx:Math.abs(points[454].x-points[234].x)*.39,
     ry:Math.abs(points[152].y-points[10].y)*.39}
    lastFace=at
   }
   const shape=at-lastFace<1800?face:null
   if(at-lastScene>=115||ready&&!busy&&at-lastSubmit>=220&&scene!==full){
    const width=288,height=Math.max(96,Math.round(width*video.videoHeight/video.videoWidth))
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;baseline=null}
    ctx.drawImage(video,0,0,width,height)
    const pixels=ctx.getImageData(0,0,width,height).data
    const result=inspectScene(pixels,width,height,baseline)
    cells=result.cells
    texture=points?featureCover(pixels,width,height,shape):null
    lastScene=at;scene=result.issue
    if(points&&!scene&&result.cells.filter(c=>c.warmChanged).length<2)baseline=result.cells
    if(ready&&!busy&&at-lastSubmit>=220&&scene!==full){
     busy=true;lastSubmit=at
     pending={shape,at,cells,missing:!points&&!faceCount,tracked:!!points}
     // 复用本轮检查的像素内存，转交后主线程不再读取它
     try{worker.postMessage({pixels,width,height,at},[pixels.buffer])}catch{disable()}
    }
   }
   usable=!!mask&&recentMask(at,lastMask,received,capturedCells,cells)
   if(!usable){mask=labels=null;lastHair=-Infinity}
   const recent=usable?mask:null
   const issue=classifyView(scene,recent,Boolean(points),faceCount,texture,pose)
   return {issue,profilePoseOnly:Boolean(points)&&profilePose(pose)&&!issue,presenceHint:!scene&&centralPresence(recent,!!shape),eyeBlocked:issue===hair||issue===eyes,faceBlocked:issue===covered||issue===full,
    maskAt:recent?lastMask:null,segmentation:failed?'不可用':recent?'运行中':ready?'等待画面':'加载中'}
  },
  review(m,location,box){
   if(m.faceCount)return
   const data=usable?labels:null
   if(location)m.issue=locatedView(m.issue,location,data)
   m.issue=reviewProfile(m.issue,box,data)
   m.eyeBlocked=m.issue===hair||m.issue===eyes
   m.faceBlocked=m.issue===covered
  },
  reset(){
   resetAt=performance.now();lastHair=lastMask=lastFace=lastScene=received=-Infinity
   usable=false;face=scene=mask=texture=baseline=labels=capturedCells=cells=null
  },
  close(){closed=true;labels=null;worker?.terminate();connected()}
 }
}

// 监测质量单独计时，未判定期间也能生成一条可追溯的异常事件
// The live UI has two valid observation paths (verified person or measured anonymous head pose).
// All other live outcomes share one bounded observation-quality episode, regardless of label flicker.
// Existing callers without explicit observationAvailable retain their original per-condition logic.
function observationQualityEvent(s,m,at,n,upgraded){
 if(typeof m.observationAvailable!=='boolean'||m.stalled||s.source!=='本机摄像头')return undefined
 let w=s.observationWatch
 if(w&&(at<=w.last||at-w.last>1500)){delete s.observationWatch;if(s.visibility===w)delete s.visibility;w=null}
 if(m.observationAvailable){
  if(!w)return undefined
  w.last=at;w.recoverySince??=at;w.recovery=(w.recovery||0)+1
  if(w.recovery>=3&&at-w.recoverySince>=150){delete s.observationWatch;if(s.visibility===w)delete s.visibility;return undefined}
  // One weak recovered frame cannot clear an already active observation warning.
  if(w.event){m.issue=w.event.name;s.visibility=w;return w.event}
  return null
 }
 const cause=Object.hasOwn(visibilityRules,m.observationCause)?m.observationCause:Object.hasOwn(visibilityRules,m.issue)?m.issue:'驾驶员身份观察受限'
 if(!w){w={at,index:n,last:at,cause,causeAt:at,causeIndex:n,counts:Object.create(null),recovery:0,event:null};Object.defineProperty(s,'observationWatch',{value:w,writable:true,configurable:true,enumerable:false})}
 w.last=at;w.recovery=0;w.recoverySince=null
 if(w.cause!==cause){w.cause=cause;w.causeAt=at;w.causeIndex=n}
 w.counts[cause]=(w.counts[cause]||0)+1
 const span=at-w.at,consistent=at-w.causeAt,rule=visibilityRules[cause]
 m.issue=cause;s.visibility=w
 const independent=[full,partial,absent,'驾驶员身份未确认'].includes(cause)
 // A genuine independent obstruction or identity conflict may start a separate episode; ordinary
 // side/cover/unknown flicker never repeats the same observation failure.
 if(w.event&&w.event.name!==cause&&independent&&consistent>=rule[0])w.event=null
 if(!w.event&&(span>=2000||consistent>=rule[0])){
  let chosen=cause
  if(consistent<300||independent&&consistent<rule[0]){
   const ranked=Object.entries(w.counts).sort((a,b)=>b[1]-a[1]),total=ranked.reduce((sum,x)=>sum+x[1],0)
   chosen=ranked[0]?.[1]>=total*.65?ranked[0][0]:'侧脸观察受限'
   if([full,partial,'驾驶员身份未确认',absent].includes(chosen)&&(chosen!==cause||consistent<visibilityRules[chosen][0]))chosen='驾驶员身份观察受限'
  }
  const r=visibilityRules[chosen],start=independent&&chosen===cause?w.causeAt:w.at,high=at-start>=r[1],level=high?'高风险':'预警'
  const event={name:chosen,at:start,index:independent&&chosen===cause?w.causeIndex:w.index,triggerAt:at,triggerIndex:n,alert:true,detector:'监测质量',severity:level,scope:'session-quality',reason:r[2]+'。本项属于监测质量，不判定个人驾驶行为。',metrics:{...m,issue:chosen,at,level}}
  w.event=event;s.events.push(event)
 }
 const event=w.event
 if(!event)return null
 m.issue=event.name;w.name=event.name
 const high=at-event.at>=visibilityRules[event.name][1]
 if(high&&event.severity!=='高风险'){upgraded(event,at,n);event.metrics={...m,at,level:'高风险'}}
 event.lastAt=at;event.endIndex=n;event.len=(at-event.at)/100
 return event
}
export function visibilityEvent(s,m,at,n,continuous,upgraded){
 const unified=observationQualityEvent(s,m,at,n,upgraded);if(unified!==undefined)return unified
 const name=m.issue,rule=Object.hasOwn(visibilityRules,name)?visibilityRules[name]:null
 if(!rule||m.stalled||s.source!=='本机摄像头'){delete s.visibility;return null}
 let track=s.visibility
 if(!continuous||track?.name!==name)track=s.visibility={name,at,index:n,firstMask:m.maskAt}
 // 单次分割结果不能独自触发头发遮眼，即使处理线程一度拥堵
 if(name===hair&&m.maskAt!=null&&m.maskAt===track.firstMask)return null
 const span=at-track.at
 if(span<rule[0]&&!(m.identityQualityReady&&['驾驶员身份观察受限','驾驶员身份未确认'].includes(name)))return null
 const high=span>=rule[1]
 let event=track.event
 const level=high?'高风险':'预警'
 if(!event){
  event={name,at:track.at,index:track.index,triggerAt:at,triggerIndex:n,alert:true,detector:'监测质量',
   severity:level,scope:'session-quality',reason:rule[2]+(m.identityPaused?'。本项属于监测质量，不判定个人驾驶行为。':''),metrics:{...m,at,level}}
  track.event=event;s.events.push(event)
 }else if(high&&event.severity!=='高风险'){
  upgraded(event,at,n)
  event.metrics={...m,at,level}
 }
 event.lastAt=at;event.endIndex=n;event.len=span/100
 return event
}
