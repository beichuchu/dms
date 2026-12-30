import test from 'node:test'
import assert from 'node:assert/strict'
import {currentRiskState} from '../dms-fusion/current-risk.js'
import {session,measure,upgradeEvent,stats} from '../dms-fusion/engine.js'
import {pausedQuality,isQualityAlert,identityWarningEligible,identityObservationState,poseObservationFallback} from '../dms-fusion/visibility.js'
import {answerPersonal} from '../dms-fusion/personal-history.js'
import {reportDocument} from '../dms-fusion/report-export.js'
import {anonymousMonitor,scenePoseEligible} from '../dms-fusion/anonymous-monitor.js'
const face=(ear=.31)=>({valid:true,ear,mar:.12,pitch:0,yaw:0,roll:0,gaze:'前方'})
test('current risk clears when eyes recover without deleting or changing historical records',()=>{
 const t=session('本机摄像头')
 for(let i=0;i<30;i++)measure(t,face(.08),1000+i*100)
 const before=currentRiskState(t,true);assert.equal(before.event.name,'持续闭眼');assert.ok(before.events.length)
 const original=t.events.map(e=>({...e}));const e=before.event
 e.ack=123;assert.equal(currentRiskState(t,true).event,e)
 measure(t,face(),4100);assert.equal(currentRiskState(t,true).event,null);assert.equal(t.events.length,original.length);assert.equal(e.ack,123)
 assert.equal(currentRiskState(t,false).level,'未监控')
 t.last={valid:false,identityPaused:true,level:'未判定'};t.active={'持续闭眼':e}
 assert.equal(currentRiskState(t,true).event,null);assert.equal(currentRiskState(t,true).level,'未判定')
})
test('high-risk activity outranks low, YOLO exact active index and quality are current only',()=>{
 const a={name:'持续闭眼',alert:true,severity:'预警',at:100,triggerAt:200,triggerIndex:1}
 const old={name:'手机使用',alert:true,severity:'高风险',detector:'YOLO',triggerIndex:2,at:50}
 const live={...old,triggerIndex:3,at:300,reason:'当前'}
 const trip={events:[old,a,live],active:{a},last:{valid:true,level:'高风险',yoloAlerts:[{name:live.name,triggerIndex:3}]}}
 assert.equal(currentRiskState(trip,true).event,live)
 upgradeEvent(a,500,8);assert.equal(currentRiskState(trip,true).event,a)
 trip.active={};trip.last={valid:true,level:'正常',yoloAlerts:[]};assert.equal(currentRiskState(trip,true).event,null)
 const vis={name:'人脸被遮挡',alert:true,severity:'预警',at:700};trip.visibility={event:vis};trip.last={valid:false,issue:vis.name,visibilityAlert:vis.name,level:'预警'}
 assert.equal(currentRiskState(trip,true).event,vis);trip.last={...trip.last,stalled:true};assert.equal(currentRiskState(trip,true).event,null)
})

test('separate device and absence quality events while identity is paused; no personal exposure or risk',()=>{
 const t={...session('本机摄像头'),driverId:'A',id:1000}
 const step=(issue,count,at,matched=false)=>measure(t,pausedQuality({issue}, {count},matched),at)
 for(let at=1000;at<=1400;at+=100)step('人脸不在摄像头范围内',0,at)
 step(null,1,1500);assert.equal(t.events.length,0)
 for(let at=1600;at<=4700;at+=100)step('摄像头被完全遮挡',0,at)
 assert.equal(t.events.length,1);assert.ok(isQualityAlert(t.events[0]));assert.equal(t.events[0].severity,'高风险');assert.equal(currentRiskState(t,true).event.name,'摄像头被完全遮挡');assert.equal(t.valid,0);assert.equal(t.risk,0)
 for(let at=4800;at<=9600;at+=100)step('人脸不在摄像头范围内',0,at)
 assert.equal(t.events.length,2);assert.equal(t.events[1].severity,'高风险');assert.equal(currentRiskState(t,true).event.name,'人脸不在摄像头范围内')
 for(let at=9700;at<=11600;at+=100)step('人脸不在摄像头范围内',2,at)
 assert.equal(t.events.length,2);assert.equal(currentRiskState(t,true).event,null)
 assert.equal(t.events.filter(e=>!isQualityAlert(e)).length,0);assert.equal(stats(t).ratio,'—')
 t.end=11700;const a=answerPersonal([t],'A','改善驾驶习惯');assert.equal(a.modelReport.alertCount,0);const report=reportDocument(t);assert.match(report,/监测质量告警：2 次/);assert.match(report,/摄像头被完全遮挡 · 监测质量/);assert.match(report,/不代表身份未确认期间的个人驾驶行为/)
 assert.equal(pausedQuality({issue:'人脸不在摄像头范围内'},undefined,false).issue,null)
 assert.equal(pausedQuality({issue:'人脸被遮挡'},{count:1},false).issue,null)
 assert.equal(pausedQuality({issue:'摄像头被部分遮挡'},{count:2},false).issue,'摄像头被部分遮挡')
})
test('pose-only preserves sustained turn timer and excludes unverified eye and behavior metrics',()=>{
 const t=session('本机摄像头')
 for(let i=0;i<5;i++)measure(t,{...face(),yaw:32},1000+i*100)
 const valid=t.valid
 for(let i=0;i<18;i++)measure(t,{valid:false,poseOnly:true,yaw:50,pitch:0,roll:0},1500+i*100)
 assert.equal(t.valid,valid);assert.equal(t.events.filter(e=>e.alert).length,1)
 const e=t.events.find(e=>e.name==='持续转头');assert.ok(e);assert.equal(e.at,1000);assert.equal(e.metrics.poseOnly,true);assert.equal(e.metrics.ear,undefined);assert.equal(currentRiskState(t,true).event,e)
 measure(t,{valid:false,identityPaused:true,issue:'驾驶员身份观察受限',identityQualityReady:true},3400)
 assert.equal(currentRiskState(t,true).event.name,'驾驶员身份观察受限')
 for(let i=1;i<16;i++)measure(t,{valid:false,identityPaused:true,issue:'驾驶员身份观察受限',identityQualityReady:true},3400+i*100)
 assert.equal(currentRiskState(t,true).event.name,'驾驶员身份观察受限');assert.equal(t.valid,valid)
})
test('single clear identity mismatch waits two seconds, never escalates or counts as personal score',()=>{
 const clear={valid:true,faceCount:1,yaw:0,pitch:0,roll:0,region:{faceBox:{x:.5,y:.5,w:.2,h:.3}}},obs={count:1}
 assert.ok(identityWarningEligible({kind:'match',id:'B'},'A',obs,clear));assert.ok(identityWarningEligible({kind:'unknown'},'A',obs,clear))
 assert.equal(identityWarningEligible({kind:'match',id:'A'},'A',obs,clear),false)
 assert.equal(identityWarningEligible({kind:'unknown'},'A',obs,{...clear,yaw:50}),false)
 assert.equal(identityWarningEligible({kind:'multiple'},'A',{count:2},clear),false)
 assert.equal(identityWarningEligible({kind:'ambiguous'},'A',obs,clear),false)
 assert.equal(identityWarningEligible({kind:'unknown'},'A',obs,{...clear,issue:'摄像头被部分遮挡'}),false)
 const t={...session('本机摄像头'),driverId:'A',id:1000};const mismatch={valid:false,identityPaused:true,issue:'驾驶员身份未确认'}
 for(let at=1000;at<3000;at+=100)measure(t,{...mismatch},at)
 assert.equal(t.events.length,0)
 for(let at=3000;at<=12000;at+=100)measure(t,{...mismatch},at)
 assert.equal(t.events.length,1);assert.equal(t.events[0].severity,'预警');assert.ok(isQualityAlert(t.events[0]));assert.equal(t.valid,0);assert.equal(t.risk,0);assert.equal(currentRiskState(t,true).event.name,'驾驶员身份未确认')
 measure(t,face(),12100);assert.equal(currentRiskState(t,true).event,null);assert.equal(t.events.length,1)
 t.end=12200;assert.equal(answerPersonal([t],'A','改善驾驶习惯').modelReport.alertCount,0);assert.match(reportDocument(t),/驾驶员身份未确认 · 监测质量/);assert.match(reportDocument(t),/<circle[^>]*fill="#e1243b"/);assert.doesNotMatch(reportDocument(t),/sessionRiskSvg/)
})
test('mixed profile/ambiguity and mismatch reaches one generic observation warning after two seconds',()=>{
 const q=identityObservationState(),a='驾驶员身份观察受限',b='驾驶员身份未确认'
 assert.equal(q.update(a,1000).ready,false);assert.equal(q.update(b,1600).ready,false);assert.equal(q.update(a,2200).ready,false);assert.equal(q.update(b,2800).ready,false)
 assert.deepEqual(q.update(b,3000),{issue:a,ready:true});assert.deepEqual(q.update(b,3200),{issue:a,ready:true})
 q.reset();for(let i=0;i<5;i++)q.update(b,4000+i*400);assert.deepEqual(q.update(b,6000),{issue:b,ready:true})
 q.reset();assert.deepEqual(q.update(a,7000,true),{issue:a,ready:true});assert.deepEqual(q.update(null,7100),{issue:null,ready:false})
})
test('anonymous scene-only pitch alarms use original down/up thresholds and never a driver record',()=>{
 for(const [pitch,name] of [[42,'低头'],[-42,'仰头']]){
  const anon=anonymousMonitor({makeYolo(){throw Error('extreme pose must not activate object detector')}})
  const view={...face(),faceCount:1,pitch,yaw:0,roll:0,region:{faceBox:{x:.5,y:.5,w:.25,h:.35}}}
  let out
  for(let at=1000;at<=8000;at+=100)out=anon.observe(null,view,{count:0},at,{kind:'no-face'})
  const e=currentRiskState(out.trip,true).event;assert.equal(e.name,name);assert.equal(e.severity,'高风险');assert.equal(e.scope,'anonymous-live');assert.equal(out.trip.driverId,undefined);assert.equal(e.metrics.ear,undefined)
  assert.equal(e.triggerAt-e.at,name==='低头'?600:800);assert.equal(out.trip.valid,0);anon.reset()
 }
})
test('actual no-face waits two seconds, clears timer on reappearance, and retains original upgrade',()=>{
 const t=session('本机摄像头'),missing={valid:false,identityPaused:true,issue:'人脸不在摄像头范围内'}
 for(let at=1000;at<=2900;at+=100)measure(t,{...missing},at)
 assert.equal(t.events.length,0);measure(t,face(),3000)
 for(let at=3100;at<5100;at+=100)measure(t,{...missing},at)
 assert.equal(t.events.length,0);measure(t,{...missing},5100)
 assert.equal(t.events.length,1);assert.equal(t.events[0].severity,'预警');assert.equal(t.events[0].triggerAt-t.events[0].at,2000)
 for(let at=5200;at<=7600;at+=100)measure(t,{...missing},at)
 assert.equal(t.events[0].severity,'高风险');assert.equal(t.events[0].upgradedAt-t.events[0].at,4500)
})
test('original central pose fallback tolerates failed geometry without assigning a person',()=>{
 const view={...face(.08),faceCount:1,yaw:65,region:{faceBox:{x:.5,y:.5,w:.13,h:.35}}}
 const unknown={kind:'unknown'},other={kind:'match',id:'other'}
 assert.equal(scenePoseEligible(view,{count:0},unknown,'own'),true)
 assert.equal(scenePoseEligible(view,{count:1},other,'own'),false)
 assert.equal(scenePoseEligible(view,{count:2},{kind:'multiple'},'own'),false)
 assert.equal(scenePoseEligible({...view,yaw:0},{count:1},unknown,'own'),false)
 assert.equal(scenePoseEligible({...view,valid:false},{count:0},unknown,'own'),false)
 const monitor=anonymousMonitor({makeYolo(){throw Error('fallback never runs YOLO')}})
 let out
 for(let at=1000;at<2500;at+=100){
  const box={...view.region.faceBox,w:at%200===0?.13:.27}
  out=monitor.observe(null,{...view,region:{faceBox:box}},{count:0},at,unknown,{poseFallback:true})
 }
 assert.equal(currentRiskState(out.trip,true).event.name,'持续转头')
 assert.equal(out.trip.valid,0);assert.equal(out.trip.driverId,undefined)
 assert.equal(out.trip.events.some(e=>e.name==='持续闭眼'),false)
 monitor.reset()
})
test('calibrated sustained turn base cap25 with signed corroboration, requires 1s and retains neutral offset',()=>{
 const ref={open:.31,closed:.08,rest:.12,mouth:.55,turn:35,pitch:0,yaw:5,roll:0}
 const view=yaw=>({...face(),yaw,iris:.5})
 const t=session('本机摄像头')
 for(let at=1000;at<=1900;at+=100)measure(t,view(35),at,ref)
 assert.equal(t.events.some(e=>e.name==='持续转头'),false)
 assert.equal(t.last.turnGate.baseThreshold,25);assert.equal(t.last.turnGate.threshold,23);assert.equal(t.last.turnGate.relativeYaw,30);assert.equal(t.last.turnGate.rawYaw,35)
 measure(t,view(35),2000,ref)
 assert.equal(t.events.find(e=>e.name==='持续转头').triggerAt,2000)
 assert.equal(t.last.turnGate.elapsedMs,1000);assert.equal(t.last.gaze,'头向提示可能偏离')
 measure(t,view(28.5),2100,ref);assert.ok(t.active['持续转头'])
 measure(t,view(25),2200,ref);assert.equal(t.active['持续转头'],undefined)
 const neutral=session('本机摄像头')
 for(let at=1000;at<=3200;at+=100)measure(neutral,view(27),at,ref)
 assert.equal(neutral.events.some(e=>e.name==='持续转头'),false)
 for(let at=3300;at<=4200;at+=100)measure(neutral,view(35),at,ref)
 measure(neutral,view(5),4300,ref);assert.equal(neutral.events.some(e=>e.name==='持续转头'),false)
 const jitter=session('本机摄像头')
 for(let at=1000;at<=2000;at+=100)measure(jitter,view(at%200===0?30.2:28.5),at,ref)
 assert.equal(jitter.events.some(e=>e.name==='持续转头'),true)
})
test('visible head pose with eye obstruction remains measurable without gaze or fatigue fabrication',()=>{
 const ref={open:.31,closed:.08,rest:.12,mouth:.55,turn:35,pitch:0,yaw:5,roll:0}
 for(const yaw of [35,-25]){
  const t=session('本机摄像头')
  for(let at=1000;at<=2300;at+=100)measure(t,{...face(),valid:true,eyeBlocked:true,yaw,iris:.8,irisLeft:.8,irisRight:.8,eyeLeft:.3,eyeRight:.3},at,ref)
  assert.ok(t.active['持续转头']);assert.equal(t.last.gaze,'无法判定');assert.equal(t.last.fatigue,null)
  assert.ok(!t.events.some(e=>e.name==='持续闭眼'||e.name==='视线离开'))
  assert.ok(!('irisLeft' in t.last));assert.ok(!('eyeLeft' in t.last))
 }
})
test('signed corroboration catches either moderate turn, not a shifted frontal camera or brief glance',()=>{
 const base={open:.31,closed:.08,rest:.12,mouth:.55,turn:35,pitch:0,roll:0}
 const view=yaw=>({...face(),yaw,irisLeft:.5,irisRight:.5,eyeLeft:.31,eyeRight:.31})
 for(const sign of [-1,1]){
  const ref={...base,yaw:sign*10},t=session('本机摄像头')
  for(let at=1000;at<=2000;at+=100)measure(t,view(sign*18),at,ref)
  assert.equal(t.events.length,0)
  for(let at=2100;at<=2600;at+=100)measure(t,view(sign*30),at,ref)
  measure(t,view(sign*10),2700,ref);assert.equal(t.events.length,0)
  for(let at=3000;at<=4100;at+=100)measure(t,view(sign*30),at,ref)
  assert.ok(t.active['持续转头']);assert.equal(t.last.turnGate.threshold,18)
  assert.match(t.active['视线离开'].reason,/头姿估计/)
  measure(t,view(sign*10),4200,ref);assert.equal(t.active['持续转头'],undefined)
  const shifted=session('本机摄像头'),shiftRef={...base,yaw:sign*30}
  for(let at=1000;at<=3000;at+=100)measure(shifted,view(sign*34),at,shiftRef)
  assert.equal(shifted.events.length,0)
 }
})
test('eye-only signed projection symmetric; head and gaze separate, short or poor eyes do not warn',()=>{
 const eye=(l,r,more={})=>({...face(),yaw:0,irisLeft:l,irisRight:r,eyeLeft:.31,eyeRight:.31,...more})
 for(const sign of [-1,1]){
  const t=session('本机摄像头'),s=sign
  for(let at=1000;at<=2500;at+=100)measure(t,eye(.5+s*.055,.5-s*.02),at)
  assert.equal(t.events.length,0)
  for(let at=2600;at<=3100;at+=100)measure(t,eye(.5+s*.13,.5+s*.12),at)
  measure(t,eye(.5,.5),3200);assert.equal(t.events.length,0)
  for(let at=3300;at<=4100;at+=100)measure(t,eye(.5+s*(at===3500?.08:.13),.5+s*(at===3500?.09:.12)),at)
  assert.ok(t.active['视线离开']);assert.match(t.active['视线离开'].reason,/双眼虹膜/);assert.equal(t.active['持续转头'],undefined)
  measure(t,eye(.5+s*.13,.5+s*.12,{eyeBlocked:true}),4200)
  assert.equal(t.active['视线离开'],undefined)
  const bad=session('本机摄像头')
  for(let at=1000;at<=2200;at+=100)measure(bad,eye(.5+s*.20,.5,{eyeLeft:.07}),at)
  assert.ok(!bad.events.some(e=>e.name==='视线离开'))
 }
})
test('short missing pose pauses turn evidence without accumulating unobserved time, resumes same event',()=>{
 const t=session('本机摄像头')
 const pose=()=>({valid:false,poseOnly:true,yaw:54,pitch:0,roll:0,faceCount:1})
 for(const at of [1000,1100,1200,1300,1400,1500])measure(t,pose(),at)
 assert.equal(t.last.turnGate.elapsedMs,500)
 for(const at of [1600,1700])measure(t,{valid:false,poseHold:true},at)
 assert.equal(t.events.length,0);assert.equal(t.valid,0)
 measure(t,pose(),1800);assert.equal(t.last.turnGate.elapsedMs,500)
 for(const at of [1900,2000,2100,2200])measure(t,pose(),at)
 assert.equal(t.events.length,0)
 measure(t,pose(),2300);assert.equal(t.events.length,1);assert.equal(t.events[0].triggerAt,2300)
 const before=t.events[0];measure(t,{valid:false,poseHold:true},2400);assert.equal(currentRiskState(t,true).event,null)
 measure(t,pose(),2500);assert.equal(t.events.length,1);assert.equal(t.active['持续转头'],before)
 assert.equal(t.last.turnGate.elapsedMs,1000);assert.ok(!Object.keys(t).includes('turnEvidence'))
 // A known conflict or an actual obstruction resets all preserved evidence.
 measure(t,{valid:false,poseHold:false},2600);measure(t,pose(),2700);assert.equal(t.last.turnGate.elapsedMs,0)
 for(const at of [2800,2900,3000])measure(t,pose(),at)
 measure(t,{valid:false,poseHold:true},3500);measure(t,pose(),3600);assert.equal(t.last.turnGate.elapsedMs,0)
})
test('2.9FPS briefly missing one frame preserves observed turn; no credit for the missing interval',()=>{
 const t=session('本机摄像头'),pose=()=>({valid:false,poseOnly:true,yaw:-55,pitch:-25,roll:27,faceCount:1})
 for(const at of [1000,1345,1690])measure(t,pose(),at)
 measure(t,{valid:false,poseHold:true},2035)
 assert.equal(t.events.length,0)
 measure(t,pose(),2380);assert.equal(t.last.turnGate.elapsedMs,690)
 measure(t,pose(),2725);assert.equal(t.last.turnGate.elapsedMs,1035)
 assert.equal(t.events.find(e=>e.name==='持续转头').triggerAt,2725)
 assert.ok(!t.events.some(e=>e.name==='低头'||e.name==='仰头'))
 const right=session('本机摄像头')
 for(const at of [1000,1345,1690,2035,2380])measure(right,{...pose(),yaw:61,roll:-25,pitch:-27},at)
 assert.ok(right.active['持续转头']);assert.ok(!right.events.some(e=>e.name==='低头'||e.name==='仰头'))
})
test('visible but unobservable side face uses distinct quality warning at two seconds, never personal risk',()=>{
 const missing={valid:false,faceCount:0,presenceHint:true},unknown={kind:'unknown'},one={count:1},zero={count:0}
 assert.equal(poseObservationFallback(missing,one,unknown,'a'),true)
 assert.equal(poseObservationFallback(missing,zero,unknown,'a'),true)
 assert.equal(poseObservationFallback({valid:false,faceCount:0},zero,unknown,'a'),false)
 assert.equal(poseObservationFallback({...missing,valid:true,yaw:55,pitch:0,roll:0},one,unknown,'a'),false)
 for(const forbidden of [{kind:'ambiguous'},{kind:'multiple'},{kind:'match',id:'b'}])assert.equal(poseObservationFallback(missing,one,forbidden,'a'),false)
 assert.equal(poseObservationFallback(missing,one,unknown,'a',true),false)
 for(const issue of ['人脸被遮挡','摄像头被完全遮挡','摄像头被部分遮挡','眼部被遮挡'])assert.equal(poseObservationFallback({...missing,issue},one,unknown,'a'),false)
 const t=session('本机摄像头'),m={valid:false,identityPaused:true,issue:'侧脸观察受限'}
 for(let at=0;at<2000;at+=100)measure(t,{...m},at)
 assert.equal(t.events.length,0);measure(t,{...m},2000);assert.equal(t.events.length,1);assert.ok(isQualityAlert(t.events[0]));assert.equal(t.events[0].name,'侧脸观察受限');assert.equal(t.events[0].scope,'session-quality');assert.match(t.events[0].reason,/不代表驾驶员实际离开座位/)
 for(let at=2100;at<=5000;at+=100)measure(t,{...m},at)
 assert.equal(t.events.length,1);assert.equal(t.events[0].severity,'高风险');assert.equal(t.valid,0)
 measure(t,{valid:false,poseOnly:true,yaw:55,pitch:0,roll:0},5100);assert.equal(currentRiskState(t,true).event,null)
})
test('unified observation watchdog survives alternating quality, unknown and brief recovered frames; one episode',()=>{
 const t=session('本机摄像头'),causes=['侧脸观察受限','人脸被遮挡','驾驶员身份观察受限',null]
 for(let i=0;i<=20;i++){
  const good=i===8||i===15,at=i*100,cause=causes[i%causes.length]
  measure(t,{valid:false,identityPaused:true,observationAvailable:good,issue:cause,observationCause:cause},at)
  if(at<2000)assert.equal(t.events.length,0)
 }
 assert.equal(t.events.length,1);const event=t.events[0];assert.ok(isQualityAlert(event));assert.equal(event.at,0);assert.equal(event.triggerAt,2000)
 for(let i=21;i<=48;i++)measure(t,{valid:false,identityPaused:true,observationAvailable:i===28,issue:causes[i%4],observationCause:causes[i%4]},i*100)
 assert.equal(t.events.length,1);assert.equal(currentRiskState(t,true).event,event);assert.equal(t.valid,0)
 measure(t,{valid:false,observationAvailable:true},4900);assert.equal(currentRiskState(t,true).event,event)
 measure(t,{valid:false,observationAvailable:true},5000);measure(t,{valid:false,observationAvailable:true},5100);assert.equal(currentRiskState(t,true).event,null)
 assert.equal(t.events.length,1)
})
test('unified watchdog preserves specific early cover, true absence, explicit mismatch and no duplicates',()=>{
 for(const [cause,wait] of [['摄像头被完全遮挡',800],['人脸被遮挡',1000],['人脸不在摄像头范围内',2000],['驾驶员身份未确认',2000]]){
  const t=session('本机摄像头')
  for(let at=0;at<=2500;at+=100){measure(t,{valid:false,identityPaused:true,observationAvailable:false,observationCause:cause},at);if(at<wait)assert.equal(t.events.length,0)}
  assert.equal(t.events.length,1);assert.equal(t.events[0].name,cause);assert.equal(t.events[0].triggerAt,wait)
 }
})
test('confirmed independent camera obstruction can transition to true no-face after distinct two-second evidence',()=>{
 const t=session('本机摄像头')
 for(let at=0;at<=3500;at+=100)measure(t,{valid:false,identityPaused:true,observationAvailable:false,observationCause:'摄像头被完全遮挡'},at)
 assert.equal(t.events.length,1)
 for(let at=3600;at<5600;at+=100)measure(t,{valid:false,identityPaused:true,observationAvailable:false,observationCause:'人脸不在摄像头范围内'},at)
 assert.equal(t.events.length,1);measure(t,{valid:false,identityPaused:true,observationAvailable:false,observationCause:'人脸不在摄像头范围内'},5600)
 assert.equal(t.events.length,2);assert.equal(t.events[1].name,'人脸不在摄像头范围内');assert.equal(t.events[1].at,3600)
})