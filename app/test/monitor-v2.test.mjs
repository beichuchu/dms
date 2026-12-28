// 模拟数据回归实时帧率、头姿、画面质量、近口行为和报告导出
import test from 'node:test'
import assert from 'node:assert/strict'
import {session,measure,frameRates,videoFrames,noseRatio,downward,stats,blank} from '../dms-fusion/engine.js'
import {calibrate,reference} from '../dms-fusion/drivers.js'
import {classifyView,inspectScene,maskEvidence,locatedView,reviewProfile,recentMask,visibilityRules} from '../dms-fusion/visibility.js'
import {createBehaviorTracker,driverFrame,driverCover,matchesCover,createYoloClient,driverVisible} from '../dms-fusion/yolo.js'
import {reportDocument} from '../dms-fusion/report-export.js'
import {answerTrip} from '../dms-fusion/report-assistant.js'
import {aggregate} from '../dms-fusion/weekly.js'

const face=(extra={})=>({valid:true,ear:.30,mar:.12,iris:.49,gaze:'前方',pitch:0,yaw:0,roll:0,...extra})
const trip=()=>({...session('本机摄像头'),id:1700000000000})
const region={x:.50,left:.2,right:.8,mouth:{x:.5,y:.5,size:.18}}
const object=(en,p=.9,x=310,y=180)=>({en,cn:en==='smoking'?'吸烟':'喝水',p,x1:x-16,x2:x+16,y1:y-12,y2:y+12})
const result=(at,boxes=[],candidates=[],metrics=face({region}),locations=[])=>driverFrame(
 {at,w:640,h:360,index:at/100,boxes,candidates,metrics,locations},metrics)

test('实时帧率区分输入与实际处理，停帧和计数器回绕后重置',()=>{
 const meter=frameRates()
 for(let i=0;i<=22;i++)meter.add(100*i,3*i)
 assert.deepEqual(meter.read(2300),{input:30,processed:10})
 assert.deepEqual(meter.read(3100),{input:0,processed:0})
 meter.add(3200,1)
 assert.equal(meter.read(3200),null)
 meter.add(3750,12)
 assert.equal(meter.read(3750).input,20)
 meter.add(3800,1)
 assert.equal(meter.read(3800),null)
 let decoded=5,dropped=1
 const video={readyState:3,videoWidth:640,getVideoPlaybackQuality:()=>({totalVideoFrames:decoded,droppedVideoFrames:dropped})}
 const source=videoFrames(video)
 assert(source.next());source.complete(0)
 decoded++;dropped++
 assert.equal(source.next(),false)
 decoded+=18;dropped+=3
 assert(source.next());source.complete(500)
 assert.deepEqual(source.rates(500),{input:30,processed:2})
 source.close()
})

test('鼻尖投影比不随缩放和侧倾改变，旧校准档案可继续用',()=>{
 const p=[]
 p[33]=[0,0];p[263]=[10,0];p[1]=[5,3];p[152]=[5,10]
 assert.equal(noseRatio(p),.3)
 assert.equal(noseRatio(p.map(([x,y])=>[13-y*3,10+x*3])),.3)
 const front=reference([.356,.331,.353].map(noseRatio=>face({noseRatio})))
 assert.equal(front.noseRatio,.353)
 assert.equal(calibrate([face(),face(),face(),front,face({yaw:15})]).noseRatio,.353)
 assert(!('noseRatio' in reference([face(),face()])))
 assert(!downward(face({pitch:7,noseRatio:.43}),{pitch:0}))
 assert(downward(face({pitch:8,noseRatio:.403}),front))
 assert(!downward(face({pitch:8,noseRatio:.403,yaw:40}),front))
 assert(!downward(face({pitch:8,noseRatio:.403,mar:.7}),front))
})

test('校准后的轻微下倾需要两种证据并持续1.1秒，遮挡、侧脸和张嘴时不走此分支',()=>{
 const ref={open:.3,closed:.1,rest:.10,mouth:.69,turn:18,pitch:1.2,yaw:0,roll:0,noseRatio:.345}
 const play=(change={},personal=ref)=>{
  const t=session('本机摄像头')
  for(let i=0;i<=15;i++){
   const feature=face({pitch:i===8?5.8:7.4,noseRatio:.382,...change})
   measure(t,feature,t.id+100*i,personal)
  }
  return t.events.filter(e=>e.name==='低头')
 }
 const events=play()
 assert.equal(events.length,1)
 assert.equal(events[0].triggerAt-events[0].at,1100)
 assert.match(events[0].reason,/1\.1秒/)
 for(const changed of [{noseRatio:.361},{pitch:6.9},{pitch:4},{yaw:21},{roll:20},{mar:.58},{eyeBlocked:true},{issue:'摄像头被部分遮挡'}]){
  assert.deepEqual(play(changed),[])
 }
 assert.deepEqual(play({},{...ref,noseRatio:undefined}),[])
})

test('深度低头可用多次独立补充定位复核，不能将缺失数据计为有效时长',()=>{
 const play=(change={},stale=false)=>{
  const t=trip()
  for(let i=0;i<12;i++){
   const downAt=stale?t.id:t.id+Math.floor(i/2)*200
   measure(t,{...blank(),located:true,issue:'人脸关键点不可用',downAt,...change},t.id+i*100)
  }
  return t
 }
 const yes=play()
 assert.equal(yes.valid,0)
 assert.equal(yes.last.level,'预警')
 assert.equal(yes.active['低头'].triggerAt-yes.id,900)
 assert.match(yes.active['低头'].reason,/补充定位/)
 assert.equal(yes.last.pitch,undefined)
 assert(!play({},true).active['低头'])
 assert(!play({issue:'人脸被遮挡'}).active['低头'])
 assert(!play({issue:'头发遮挡眼睛'}).active['低头'])
 assert(!play({located:false}).active['低头'])
 // 人脸恢复后的同一动作不能再开一次事件
 measure(yes,face({pitch:24}),yes.id+1200)
 assert.equal(yes.events.filter(e=>e.name==='低头').length,1)
 assert.equal(yes.active['低头'].len,12)
})

test('等待补充定位的短时空档只接受本帧自己的单人结果，不跨越归属冲突',()=>{
 const m={valid:false,located:true,faceCount:0}
 const f={at:1400,metrics:m,located:true,locations:[{x:.51}]}
 assert(driverVisible(f,m,1460,1200,1600))
 assert(!driverVisible(f,m,1460,1450,1600))
 assert(!driverVisible(f,m,1460,1200,1800))
 assert(!driverVisible(f,{...m,faceCount:1},1460,1200,1600))
 assert(!driverVisible(f,{...m,located:false},1460,1200,1600))
 assert(!driverVisible({...f,locations:[{x:.5},{x:.9}]},m,1460,1200,1600))
})

test('斜向低头需要俯角和鼻尖下移互相印证，单纯侧转、遮挡和大侧倾不放宽条件',()=>{
 const side=face({yaw:-30,pitch:12,noseRatio:.43})
 const ref={noseRatio:.34}
 assert(downward(side,null))
 assert(downward({...side,pitch:9.5,noseRatio:.40},ref))
 assert(!downward({...side,pitch:13,noseRatio:.337},{noseRatio:.272}))
 for(const changed of [{noseRatio:.38},{pitch:4},{roll:19},{issue:'人脸被遮挡'},{mar:.47},{yaw:38},{eyeBlocked:true}]){
  assert(!downward({...side,...changed},null))
  assert(!downward({...side,...changed},ref))
 }
 assert(downward({...side,pitch:21,yaw:42},null))
 assert(!downward({...side,pitch:22,yaw:52,roll:20,noseRatio:.33},ref))
 assert(downward({...side,pitch:22,yaw:52,roll:20,noseRatio:.45},ref))
})

test('短暂低头不报警，持续下倾按毫秒触发，轻微回摆不割裂仰头和低头',()=>{
 const t=trip()
 const p=[0,12,12,0,12,12,9,12,12,9,12,12,0,-26,-26,-26,-26,-26,-26,-26,-26,-26]
 p.forEach((pitch,i)=>measure(t,face({pitch}),t.id+100*i))
 assert.deepEqual(t.events.map(e=>[e.name,e.triggerAt-e.at]),[['低头',600],['仰头',800]])
 const both=trip()
 for(let i=0;i<=15;i++)measure(both,face({pitch:18,ear:.12}),both.id+i*100)
 assert.match(both.events.find(e=>e.name==='持续闭眼').reason,/同时检测到低头/)
})

test('整幅丢失细节与单侧遮挡分开识别，对称黑边不中断监测',()=>{
 const board=(left=0,right=0)=>{
  const pixels=new Uint8ClampedArray(192*128*4)
  for(let y=0;y<128;y++)for(let x=left;x<192-right;x++){
   const k=(y*192+x)*4
   pixels[k]=pixels[k+1]=pixels[k+2]=40+((x+3*y)%48)*4
  }
  return inspectScene(pixels,192,128).issue
 }
 assert.equal(board(),null)
 assert.equal(board(192),'摄像头被完全遮挡')
 assert.equal(board(48),'摄像头被部分遮挡')
 assert.equal(board(36,36),null)
 assert.equal(classifyView(null,null,false,1),'人脸不在摄像头范围内')
 assert.equal(classifyView(null,{head:.21,face:.13,hand:.4,cloth:0},false,0),'人脸被遮挡')
 assert.equal(classifyView(null,{eyeCover:.55},true,1),'眼部被遮挡')
})

test('刚打开时单侧灰色挡片有清晰边界才提示，对称灰边和自然明暗过渡不触发',()=>{
 const w=288,h=160
 function sample(side,other=0,fade=false){
  const pixels=new Uint8ClampedArray(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const k=(y*w+x)*4
   const d=side==='left'?x:side==='right'?w-1-x:side==='top'?y:h-1-y
   const depth=side==='left'||side==='right'?w:h
   const ratio=fade?Math.min(1,Math.max(0,d-52)/32):1
   const delta=d<52||d>=depth-other?0:ratio*(40+((x+5*y)%40))
   pixels[k]=pixels[k+1]=pixels[k+2]=114+delta
  }
  return inspectScene(pixels,w,h).issue
 }
 for(const side of ['left','right','top','bottom']){
  assert.equal(sample(side),'摄像头被部分遮挡')
  assert.equal(sample(side,52),null)
  assert.equal(sample(side,0,true),null)
 }
})

test('斜向和弧形遮挡无需占满画面的一条边，深色内饰、单侧阴影和对称黑边不误报',()=>{
 const w=288,h=162
 function sample(shape){
  const data=new Uint8ClampedArray(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=4*(y*w+x),u=x/w,v=y/h
   const background=48+((x*7+y*3)%41)*4
   const level=shape(u,v)
   if(level==='finger'){
    data[i]=138+75*u;data[i+1]=52+16*u;data[i+2]=35+20*v
   }else data[i]=data[i+1]=data[i+2]=level??background
  }
  return inspectScene(data,w,h).issue
 }
 const expected='摄像头被部分遮挡'
 assert.equal(sample((u,v)=>u+v<.73?2:null),expected)
 assert.equal(sample((u,v)=>Math.hypot((u-.5)/.28,v/.66)<1?'finger':null),expected)
 assert.equal(sample((u,v)=>Math.hypot((u-.50)/.26,(v-.48)/.38)<1?115:null),expected)
 assert.equal(sample((u,v)=>u>.57&&v<.68?17:null),null)
 assert.equal(sample((u,v)=>u+v<.76?24:null),null)
 assert.equal(sample(u=>u<.29||u>.71?1:null),null)
})

test('模拟指尖透光渐变能区分完全和部分遮挡，保留纹理的红色物体不直接告警',()=>{
 const w=288,h=168
 function sample(depth,texture){
  const pixels=new Uint8ClampedArray(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const n=4*(y*w+x)
   const v=x<depth&&!texture?0:((x*3+y*7)%36)*2
   pixels[n]=66+x*.35+y*.27+v
   pixels[n+1]=18+x*.12+y*.14
   pixels[n+2]=16+x*.10+y*.13
  }
  return inspectScene(pixels,w,h).issue
 }
 assert.equal(sample(w,false),'摄像头被完全遮挡')
 assert.equal(sample(96,false),'摄像头被部分遮挡')
 assert.equal(sample(96,true),null)
})

test('头发只覆盖单眼也要提醒，被挡住的眼睛不计入闭眼时长和PERCLOS',()=>{
 const mask=new Uint8Array(100*80).fill(3)
 for(let j=12;j<33;j++)mask.fill(1,j*100+19,j*100+41)
 const shape={left:[{x:.2,y:.3},{x:.4,y:.3}],right:[{x:.6,y:.3},{x:.8,y:.3}],x:.5,y:.43,rx:.29,ry:.31}
 const evidence=maskEvidence(mask,100,80,shape)
 const issue=classifyView(null,evidence,true,1)
 assert.equal(issue,'头发遮挡眼睛')
 assert.equal(classifyView('摄像头被完全遮挡',evidence,true,1),'摄像头被完全遮挡')
 const t=trip()
 for(let i=0;i<42;i++)measure(t,face({ear:.04,eyeBlocked:true,issue}),t.id+i*100)
 assert.deepEqual(t.events.map(e=>e.name),[issue])
 assert.equal(t.last.perclos,null);assert.equal(t.last.ear,null)
 for(const snapshot of [t.events[0].metrics,t.events[0].warningEvidence.metrics]){
  assert.equal(snapshot.ear,null);assert.equal(snapshot.gaze,'无法判定')
  assert.equal(snapshot.perclos,null);assert.equal(snapshot.fatigue,null)
 }
 assert.equal(t.last.gaze,'无法判定');assert.equal(t.closed,0)
 assert.equal(t.window.length,0)
 measure(t,face(),t.id+4200)
 assert.equal(t.last.level,'正常')
 assert.equal(t.last.perclos,0)
})

test('轻度发丝重叠须有持续证据，眼角上方的刘海与侧脸不放宽条件',()=>{
 const shape={left:[{x:.2,y:.3},{x:.4,y:.3}],right:[{x:.6,y:.3},{x:.8,y:.3}],x:.5,y:.43,rx:.29,ry:.31}
 const mask=new Uint8Array(100*80).fill(3)
 for(let j=19;j<26;j++)mask.fill(1,j*100+28,j*100+32)
 const thin=maskEvidence(mask,100,80,shape)
 assert(thin.fringe&&thin.hair<.37)
 assert.equal(classifyView(null,thin,true,1),null)
 assert.equal(classifyView(null,{...thin,fringeConfirmed:true},true,1),'头发遮挡眼睛')
 assert(!maskEvidence(mask,100,80,{...shape,x:.67}).fringe)
 mask.fill(3)
 for(let j=18;j<22;j++)mask.fill(1,j*100+19,j*100+24)
 assert(!maskEvidence(mask,100,80,shape).fringe)
})

test('各种画面异常分别计时、升级和恢复，重复采样不能复制告警',()=>{
 for(const [issue,[warning,high]] of Object.entries(visibilityRules)){
  const t=trip()
  for(let ms=0;ms<=high+300;ms+=50)measure(t,{...blank(),issue},t.id+ms)
  assert.equal(t.events.length,1,issue)
  const [e]=t.events
  assert.equal(e.triggerAt-e.at,warning)
  assert.equal(e.upgradedAt-e.at,high)
  assert.equal(t.last.level,'高风险')
  assert.equal(t.valid,0);assert.equal(stats(t).ratio,'—')
  measure(t,face(),t.id+high+400)
  assert.equal(t.visibility,undefined)
  assert.equal(t.last.level,'正常')
 }
 const t=trip()
 for(const at of [0,500,1900,2300,2800])measure(t,{...blank(),issue:'人脸不在摄像头范围内'},t.id+at)
 assert.equal(t.events.length,0)
})

test('周趋势不把眼睛被挡住的时段算作零疲劳，眼部数据中断在曲线上留空',()=>{
 const t=trip()
 t.driverId='模拟数据'
 const week=()=>[...aggregate([t],t.driverId,t.source).values()][0]
 for(let i=0;i<10;i++)measure(t,face({eyeBlocked:true,issue:'头发遮挡眼睛'}),t.id+i*100)
 t.end=t.last.at
 assert.equal(week().f,null)
 measure(t,face({fatigue:.5}),t.id+1000)
 measure(t,face({fatigue:.5}),t.id+1100)
 measure(t,face({eyeBlocked:true}),t.id+1200)
 t.end=t.last.at
 assert.equal(week().f,50)
 assert.equal(t.samples.at(-1).f,null)
 assert.equal(t.samples.at(-2).f,.5)
})

test('喝水行为大框与杯子小框重合时保留两种置信度，手机遮住杯子时不合并',()=>{
 const action={...object('drinking',.92),x1:148,x2:425,y1:100,y2:285}
 const cup={...object('drinking',.37),source:'head',x1:204,x2:332,y1:166,y2:258}
 const frame=result(0,[action],[cup])
 assert.equal(frame.boxes.length,1)
 assert.equal(frame.boxes[0].p,.37);assert.equal(frame.boxes[0].primaryP,.92)
 assert.equal(frame.boxes[0].x1,204);assert(!frame.boxes[0].candidate)
 const phone={...cup,en:'phone',source:'inc'}
 assert.equal(result(0,[action,phone],[cup]).boxes[0].x1,148)
 const beyond={...cup,x1:515,x2:565}
 assert.equal(result(0,[action],[beyond]).boxes[0].x1,148)
 const tracker=createBehaviorTracker(),all=[]
 for(let i=0;i<=10;i++)all.push(...tracker.update(result(i*100,[action],[cup]),100*i,i).added)
 assert.equal(all.length,1)
 assert.equal(all[0].triggerAt,700)
 assert.match(all[0].reason,/92%.*37%/)
})

test('口部附近的强框快速触发，远离口部保留原时长，低分孤帧不计',()=>{
 for(const [key,when,old] of [['smoking',600,1000],['drinking',700,1200]]){
  for(const [x,limit] of [[310,when],[460,old]]){
   const tracker=createBehaviorTracker(),events=[]
   for(let ms=0;ms<=1600;ms+=100)events.push(...tracker.update(result(ms,[object(key,.92,x)]),ms,ms/100).added)
   assert.equal(events.length,1)
   assert.equal(events[0].triggerAt,limit)
  }
  const tracker=createBehaviorTracker()
  for(let i=0;i<40;i++){
   const weak=i%3===0?[object(key,.41)]:[]
   assert(!tracker.update(result(i*100,[],weak),i*100,i).added.length)
  }
 }
})

test('端面低分候选必须贴近嘴部，排除横向露齿和贴着脸颊的长窄手机框',()=>{
 const candidate=(en,w,h,x=320,y=180)=>{
  const box={...object(en,.21),source:'head',x1:x-w/2,x2:x+w/2,y1:y-h/2,y2:y+h/2}
  return result(0,[],[box]).boxes.length
 }
 assert.equal(candidate('smoking',16,12),1)
 assert.equal(candidate('smoking',36,12),0)
 assert.equal(candidate('smoking',16,12,383),0)
 assert.equal(candidate('drinking',88,94),1)
 assert.equal(candidate('drinking',51,105,284,209),0)
 assert.equal(candidate('drinking',85,92,415),0)
})

test('弱框须经过空间和时序复核，多次弱命中保持预警，不能单独升级',()=>{
 for(const key of ['smoking','drinking']){
  const tracker=createBehaviorTracker(),events=[]
  for(let ms=0;ms<=4000;ms+=100){
   const b={...object(key,.43),source:'head'}
   events.push(...tracker.update(result(ms,[],[b]),ms,ms/100).added)
  }
  assert.equal(events.length,1)
  assert.equal(events[0].severity,'预警')
  assert.equal(events[0].triggerAt,900)
  assert(events[0].box.confirmed)
  assert.match(events[0].reason,/补充检测头/)
  assert(!result(0,[],[object(key,.46,490)]).boxes.length)
  assert(!result(0,[],[object(key,.46,310,90)]).boxes.length)
  assert.equal(result(0,[object('phone')],[object(key,.46)]).boxes.length,1)
  const jump=createBehaviorTracker()
  for(let i=0;i<30;i++)assert(!jump.update(result(i*100,[],[object(key,.41,i%2?286:354)]),i*100,i).added.length)
 }
})

test('短促的饮水或吸烟只接受连续多帧近口高分证据，漏帧或低分不能触发',()=>{
 function alerts(key,frames){
  const tracker=createBehaviorTracker(),events=[]
  for(const [ms,p] of frames){
   const box={...object(key,p),source:'head'}
   events.push(...tracker.update(result(ms,[],p?[box]:[]),ms,ms/100).added)
  }
  return events.map(e=>e.triggerAt)
 }
 assert.deepEqual(alerts('drinking',[[0,.60],[160,.58],[320,.48]]),[320])
 assert.deepEqual(alerts('drinking',[[0,.60],[160,.44],[320,.67]]),[])
 assert.deepEqual(alerts('drinking',[[0,.50],[160,.50],[320,.69]]),[])
 assert.deepEqual(alerts('drinking',[[0,.80],[160,.73],[230,0],[320,.69]]),[])
 assert.deepEqual(alerts('drinking',[[0,.81],[160,.85],[550,.88]]),[])
 assert.deepEqual(alerts('smoking',[[0,.74],[150,.60],[300,.71],[450,.76]]),[450])
 assert.deepEqual(alerts('smoking',[[0,.74],[150,.60],[300,.65],[450,.76]]),[])
})

test('极低分的杯底框需要完整口部关键点，五点定位时采用更高的下限',()=>{
 const cup={...object('drinking',.15),x1:280,x2:360,y1:140,y2:220,source:'head'}
 const pose={x:.5,p:.94,mouth:region.mouth}
 const m={...blank(),locate:true}
 assert.equal(result(0,[],[cup]).boxes.length,1)
 assert.equal(result(0,[],[cup],m,[pose]).boxes.length,0)
 assert.equal(result(0,[],[{...cup,p:.18}],m,[pose]).boxes.length,1)
})

test('喝水检测头切换时可连续复核，两次专项以外还需要第三帧较强的近口证据',()=>{
 function drink(sources,strong=.64){
  const tracker=createBehaviorTracker(),events=[]
  for(const [i,source] of sources.entries()){
   const frame=result(i*160,[],[{...object('drinking',source==='head'?.63:strong),source}])
   events.push(...tracker.update(frame,i*160,i).added)
  }
  return events.map(e=>e.triggerAt)
 }
 assert.deepEqual(drink(['head','inc','head']),[320])
 assert.deepEqual(drink(['inc','head','inc']),[])
 assert.deepEqual(drink(['head','inc','head'],.58),[])
})

test('同一帧内的两路弱框只计一次，跨帧两次互证后才可提前提醒',()=>{
 const run=times=>{
  const tracker=createBehaviorTracker(),events=[]
  for(const at of [0,180,360,540]){
   const cup={...object('drinking',times.includes(at)?.53:.32),source:'head'}
   const pair={...object('drinking',.44),source:'inc'}
   const frame=result(at,[],times.includes(at)?[pair,cup]:[cup])
   assert.equal(frame.boxes.length,1)
   events.push(...tracker.update(frame,at,0).added)
  }
  return events
 }
 assert.equal(run([180]).length,0)
 const items=run([180,540]);assert.equal(items.length,1)
 assert.equal(items[0].triggerAt,540)
 assert.match(items[0].reason,/两路检测框重合/)
})

test('短时挡住嘴部不重复登记同一杯水，丢失的时间、不同人脸和超过时限的画面不接续',()=>{
 function resume(at,where,faceCount=1){
  const tr=createBehaviorTracker()
  const cup={...object('drinking',.7),source:'head'}
  for(const ms of [0,160,320])tr.update(result(ms,[],[cup]),ms,1)
  tr.suspend(420)
  assert.equal(tr.update(null,420,2).active.length,0)
  const m=face({region:{...region,mouth:where},faceCount})
  tr.suspend(at+130)
  return tr.update(result(at,[],[cup],m),at+160,3)
 }
 const same=resume(800,region.mouth)
 assert.equal(same.added.length,0)
 assert.equal(same.active.length,1)
 assert.equal(same.active[0].len,3.2)
 assert.equal(resume(880,region.mouth).active.length,0)
 assert.equal(resume(680,{...region.mouth,y:.76}).active.length,0)
 assert.equal(resume(680,region.mouth,2).active.length,0)
})

test('关键点缺失时只按可靠眼位复核遮挡，清晰人脸不误报遮挡，侧脸不推断头发遮眼',()=>{
 const data={width:160,height:100,classes:new Uint8Array(16000).fill(3)}
 const location={x:.5,mouth:{x:.5,y:.7,size:.36},eyes:[{x:.36,y:.42},{x:.64,y:.42}]}
 assert.equal(locatedView('人脸被遮挡',location,data),'人脸关键点不可用')
 for(let y=34;y<50;y++)data.classes.fill(1,160*y+44,160*y+70)
 assert.equal(locatedView('人脸不在摄像头范围内',location,data),'头发遮挡眼睛')
 assert.equal(locatedView('人脸被遮挡',location,data),'头发遮挡眼睛')
 assert.equal(locatedView('摄像头被部分遮挡',location,data),'摄像头被部分遮挡')
 assert.equal(locatedView('人脸不在摄像头范围内',location,null),'人脸关键点不可用')
 const side={...location,eyes:[{x:.36,y:.42},{x:.4,y:.42}]}
 assert.equal(locatedView('人脸不在摄像头范围内',side,data),'人脸关键点不可用')
 for(let y=34;y<50;y++)data.classes.fill(2,160*y+44,160*y+70)
 assert.equal(locatedView('人脸不在摄像头范围内',location,data),'眼部被遮挡')
})

test('补充定位不得归属侧座或位置冲突的人脸，也不能把缺少关键点计入有效观测',()=>{
 const m={...blank(),locate:true},b=object('smoking')
 const center={...region,p:.9}
 const check=faces=>result(100,[b],[],m,faces)
 assert(check([center]).located)
 assert.equal(check([center]).location,center)
 assert.equal(check([center]).boxes.length,1)
 for(const faces of [[],[{...center,p:.71}],[{...center,x:.83}],[{...center,x:.45},{...center,x:.55}]]){
  assert.equal(check(faces).boxes.length,0)
  assert.equal(check(faces).location,null)
 }
 assert(!result(200,[b],[],blank(),[center]).located)
 const t=trip()
 for(let i=0;i<10;i++)measure(t,{...m,located:true,yoloAlerts:[{name:'吸烟',severity:'预警'}]},t.id+i*100)
 assert.equal(t.valid,0)
 assert.equal(t.last.level,'预警')
})

test('已确认告警保留颜色、等级及证据，报告可按遮挡类别查询',()=>{
 const t=trip()
 for(let i=0;i<16;i++)measure(t,{...blank(),issue:'摄像头被部分遮挡'},t.id+i*100)
 measure(t,face(),t.id+1600)
 for(let i=0;i<39;i++)measure(t,{...blank(),issue:'摄像头被完全遮挡'},t.id+1700+i*100)
 t.end=t.last.at
 t.events[0].ack=t.end
 const html=reportDocument(t)
 assert.match(html,/class="warning"/)
 assert.match(html,/class="danger"/)
 assert.match(html,/summaryCount danger/)
 assert.equal(answerTrip(t,'镜头遮挡有多少次').evidence.length,2)
})

test('口鼻遮挡需匹配中央驾驶员，乘客、近口饮水和眼部警告分别保留',()=>{
 const center={covered:true,p:.98,x:.5,y:.43,w:.26,h:.40},passenger={...center,x:.85}
 const metrics=face({region,faceCount:2})
 const frame={covers:[center,passenger],metrics,boxes:[]}
 assert.deepEqual(driverCover(frame),center)
 assert.equal(driverCover({...frame,covers:[passenger]}),null)
 assert.equal(driverCover({...frame,covers:[{...center,p:.7}]}),null)
 assert.equal(driverCover({...frame,covers:[{...center,p:.94}]}),null)
 assert.equal(driverCover({...frame,metrics:blank(),covers:[{...center,p:.94}]}).p,.94)
 assert.equal(driverCover({...frame,covers:[{...center,x:.49},{...center,x:.51}]}),null)
 assert.equal(driverCover({...frame,covers:[{...center,covered:false},passenger]}),null)
 assert.equal(driverCover({...frame,boxes:[object('drinking',.91)]}),null)
 assert.equal(driverCover({...frame,boxes:[object('smoking',.83)]}),null)
 assert.equal(matchesCover(center,{...blank(),faceCount:1}),false)
 assert.equal(matchesCover(center,{...blank(),faceCount:0}),true)
 assert.equal(matchesCover(center,{...metrics,eyeBlocked:true}),false)
 assert.equal(matchesCover(center,{...metrics,issue:'摄像头被部分遮挡'}),false)
 assert.equal(matchesCover(center,{...metrics,region:{...region,x:.68}}),false)
})

test('同帧并行请求保留当帧位置、截图和索引，关闭后忽略返回值',async()=>{
 const original={document:globalThis.document,fetch:globalThis.fetch}
 const canvas={getContext:()=>({drawImage(){}}),toDataURL:(type,q)=>{
  assert.equal(type,'image/jpeg')
  assert.equal(q,.82)
  return 'data:image/jpeg;base64,/9j/2Q=='
 }}
 const requests=[]
 globalThis.document={createElement:()=>canvas}
 globalThis.fetch=(url,opts)=>new Promise(resolve=>requests.push({url,opts,resolve}))
 try{
  const client=createYoloClient(),video={videoWidth:1280,videoHeight:720},now=Date.now()
  const raw={boxes:[object('smoking')],weights:'inc',w:640,h:360,locations:[],covers:[]}
  const response={ok:true,json:async()=>raw}
  // 模拟上一帧驾驶员不在位，本帧在请求发出后完成关键点检测
  const current=client.sample(video,now,24,blank())
  assert.equal(requests.length,1)
  assert.equal(requests[0].opts.headers['X-DMS-Locate'],'1')
  assert.equal(requests[0].opts.headers['X-DMS-Cover'],'1')
  assert.equal(client.sample(video,now+300,25,blank()),undefined)
  assert.equal(requests.length,1)
  Object.assign(current,face({region}))
  requests[0].resolve(response)
  await new Promise(resolve=>setImmediate(resolve))
  const result=client.take()
  assert.deepEqual([result.index,result.at,result.boxes.length],[24,now,1])
  assert.equal(result.jpeg.type,'image/jpeg')
  assert.equal(result.jpeg.size,4)
  assert.deepEqual([canvas.width,canvas.height],[640,360])
  assert.equal(client.take(),null)
  Object.assign(client.sample(video,now+350,26,current),blank())
  client.close()
  requests[1].resolve(response)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(client.latest,null)
  assert.equal(client.take(),null)
 }finally{
  globalThis.fetch=original.fetch
  if(original.document)globalThis.document=original.document
  else delete globalThis.document
 }
})

test('侧脸位置偏离画面中心时只复核脸框内的分割区域，手部遮挡仍需提示',()=>{
 const data={classes:new Uint8Array(10000).fill(4),width:100,height:100}
 const box={x:.61,y:.28,w:.20,h:.28}
 for(let y=16;y<40;y++)data.classes.fill(3,y*100+50,y*100+72)
 assert.equal(reviewProfile('人脸被遮挡',box,data),'人脸关键点不可用')
 assert.equal(reviewProfile('头发遮挡眼睛',box,data),'头发遮挡眼睛')
 assert.equal(reviewProfile('人脸不在摄像头范围内',null,data),'人脸不在摄像头范围内')
 data.classes.fill(2)
 assert.equal(reviewProfile('人脸被遮挡',box,data),'人脸被遮挡')
})

test('分割慢时按采集和返回时刻双重过期，画面改变或仅有一份结果均不能延长遮眼',()=>{
 const previous=Array.from({length:96},()=>({mean:95}))
 const repeated=previous.map(x=>({mean:x.mean+4}))
 const next=previous.map((x,i)=>({mean:i%12===5||i%12===6?189:x.mean}))
 assert.equal(recentMask(1300,0,650,previous,repeated),true)
 assert.equal(recentMask(1600,0,650,previous,repeated),false)
 assert.equal(recentMask(1900,0,1200,previous,repeated),false)
 assert.equal(recentMask(960,0,650,previous,next),false)
 const t=trip()
 for(let i=0;i<10;i++)measure(t,face({issue:'头发遮挡眼睛',eyeBlocked:true,maskAt:10}),t.id+100*i)
 assert.equal(t.events.length,0)
 measure(t,face({issue:'头发遮挡眼睛',eyeBlocked:true,maskAt:610}),t.id+1000)
 assert.equal(t.events.length,1)
 assert.equal(t.last.fatigue,null)
 measure(t,face(),t.id+1100)
 assert.equal(t.last.visibilityAlert,undefined)
})

test('模拟数据中重新看到近口饮水容器时仅累计连续有效命中的时间',()=>{
 function series(reset,stale,shift,nearby=true,faces=1){
  const tracker=createBehaviorTracker()
  const first=object('drinking',.78,nearby?293:120)
  tracker.update(result(0,[first]),0,1)
  tracker.update(result(170,[first]),170,2)
  tracker.suspend(310)
  if(reset)tracker.reset()
  const at=stale?890:580
  const x=nearby?335:130
  const last=object('drinking',.77,x)
  const moved={...region,x:region.x+shift,mouth:{...region.mouth,x:region.mouth.x+shift}}
  return tracker.update(result(at,[last],[],face({region:moved,faceCount:faces})),at,3)
 }
 const close=series(false,false,0)
 assert.equal(close.added.length,1)
 assert.equal(close.added[0].len,1.7)
 assert.equal(close.added[0].triggerAt,580)
 assert.match(close.added[0].reason,/3次近口/)
 for(const args of [[true,false,0],[false,true,0],[false,false,.12],[false,false,0,false],[false,false,0,true,2]]){
  assert.equal(series(...args).added.length,0)
 }
})

test('模拟数据中静止物体、头部一起平移、缺少连续证据或置信度过低均不提前触发',()=>{
 function probe(changes,loss=false){
  const tracker=createBehaviorTracker(),events=[]
  for(const [at,x,driver,width,p]of changes){
   const moved={...region,mouth:{...region.mouth,x:driver/640}}
   const box={...object('drinking',p,x),x1:x-width/2,x2:x+width/2,y1:162,y2:198,source:'head'}
   if(loss&&at)tracker.suspend(at-150)
   events.push(...tracker.update(result(at,[],[box],face({region:moved})),at,1).added)
  }
  return events
 }
 const fixed=[[0,313,320,38,.35],[180,313,320,38,.25],[400,313,320,38,.33],[660,313,320,38,.47]]
 assert.equal(probe(fixed).length,0)
 assert.equal(probe(fixed.map(([t,x,y,w,p],i)=>[t,x+i*12,y+i*12,w,p])).length,0)
 assert.equal(probe(fixed.map(([t,x,y,w,p],i)=>[t,x+i*7,y,w,.19])).length,0)
 assert.equal(probe(fixed.map(([t,x,y,w,p],i)=>[i*440,x+i*8,y,w,p]),true).length,0)
 assert.equal(probe(fixed.map(([t,x,y,w,p],i)=>[t,x+i*7,y,w,p])).length,1)
 assert.equal(probe(fixed.map(([t,x,y,w,p],i)=>[t,x,y,w+i*5,p])).length,1)
})

test('模拟数据中副驾驶在场时转杯预警必须有中央连续证据和两路交叉确认',()=>{
 function replay(both,breakAt=-1,center=.5){
  const tracker=createBehaviorTracker(),events=[]
  for(const [i,p] of [.3,.63,.32,.66,.55].entries()){
   const frame=result(i*180,[],[{...object('drinking',p,298+i*9),source:'head'}],face({faceCount:2,region:{...region,x:center}}))
   if(i===1&&both)frame.boxes[0].corroborated=true
   if(i===breakAt)tracker.suspend(frame.at-10)
   events.push(...tracker.update(frame,frame.at,i).added)
  }
  return events.length
 }
 assert.equal(replay(true),1)
 assert.equal(replay(false),0)
 assert.equal(replay(true,2),0)
 assert.equal(replay(true,-1,.72),0)
})
