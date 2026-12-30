import test from 'node:test';
import assert from 'node:assert/strict';
import {driverFrame} from '../dms-fusion/yolo.js';
import {modelId,unit,template,candidate,enrollment,stableIdentity,verifiedFrame,sameIdentityEpoch,identityRegion,faceMatch,calibrationIdentity,duplicateIdentity,verificationStatus,poseContinuity} from '../dms-fusion/identity-lock.js';
const vec=i=>Array.from({length:128},(_,j)=>i===j?1:0)
const p=(id,v)=>({id,identity:{model:modelId,vector:v}})
const a=p('driver',vec(0)),b=p('passenger',vec(1)),roster=[a,b]
const box={x:.5,y:.5,w:.25,h:.3}
const obs=(vector=vec(0),count=1)=>({count,faces:count===1?[{vector,box}]:[]})
const m={valid:true,faceCount:1,region:{faceBox:box}}
test('unknown, multiple and near tie reject; unique known match only',()=>{
 assert.equal(candidate(obs(),roster),'driver')
 assert.equal(candidate(obs(vec(2)),roster),null)
 assert.equal(candidate(obs(vec(0),2),roster),null)
 assert.equal(candidate(obs(vec(0),0),roster),null)
 assert.equal(candidate(obs(),[a,p('duplicate',vec(0))]),null)
 assert.equal(candidate(obs(),[{id:'driver',ref:{open:.5}}]),null)
 assert.equal(unit([1]),null)
})
test('identity enrollment requires coherent samples and refuses duplicate; deletion independent',()=>{
 assert.equal(enrollment([vec(0),vec(0)],roster,'driver'),null)
 assert.equal(enrollment([vec(0),vec(0),vec(1)],roster,'driver'),null)
 assert.equal(enrollment([vec(1),vec(1),vec(1)],roster,'driver'),null)
 assert.ok(enrollment([vec(0),vec(0),vec(0)],roster,'driver'))
 const legacy={id:'driver',ref:{open:.3},identity:a.identity};delete legacy.identity;
 assert.deepEqual(legacy.ref,{open:.3});assert.equal(template(legacy),null)
})
test('stability requires multiple distinct fresh matching frames; departure resets',()=>{
 const s=stableIdentity()
 assert.equal(s.update('driver',100),null)
 assert.equal(s.update('driver',200),null)
 assert.equal(s.update('driver',200),null)
 assert.equal(s.update('driver',300),null)
 assert.equal(s.update('driver',400),null)
 assert.equal(s.update('driver',500),'driver')
 assert.equal(s.update(null,600),null)
 assert.equal(s.update('driver',700),null)
 assert.equal(s.update('driver',4000),null)
 assert.equal(s.update('passenger',4100),null)
})
test('same-frame identity, geometry and locked person; no switching',()=>{
 assert.equal(verifiedFrame(obs(),m,roster,'driver'),true)
 assert.equal(verifiedFrame(obs(vec(1)),m,roster,'driver'),false)
 assert.equal(verifiedFrame(obs(vec(0),2),m,roster,'driver'),false)
 assert.equal(verifiedFrame(obs(),{...m,faceCount:2},roster,'driver'),false)
 assert.equal(verifiedFrame(obs(),{...m,region:{faceBox:{...box,x:.8}}},roster,'driver'),false)
 assert.equal(verifiedFrame(obs(),{...m,valid:false},roster,'driver'),false)
 assert.equal(verifiedFrame(obs(),m,[b],'driver'),false)
})
test('driver + unknown passenger can retain fatigue identity; other known profile cannot replace driver',()=>{
 const passenger={x:.5,y:.5,w:.18,h:.28},driver={x:.22,y:.5,w:.20,h:.3}
 const data={count:2,faces:[{vector:vec(2),box:passenger},{vector:vec(0),box:driver}]}
 assert.equal(candidate(data,roster),'driver')
 assert.deepEqual(faceMatch(data,roster,'driver')?.box,driver)
 const points=b=>[{x:b.x-b.w/2,y:b.y-b.h/2},{x:b.x+b.w/2,y:b.y+b.h/2}]
 const region=identityRegion([points(passenger),points(driver)],driver)
 assert.equal(region.index,1)
 assert.equal(region.identitySeparated,true)
 assert.equal(verifiedFrame(data,{valid:true,faceCount:2,region},roster,'driver'),true)
 assert.equal(faceMatch({count:2,faces:[{vector:vec(0),box:driver},{vector:vec(0),box:passenger}]},roster,'driver'),null)
 const both={count:2,faces:[{vector:vec(1),box:passenger},{vector:vec(0),box:driver}]}
 assert.equal(candidate(both,roster),null)
 assert.equal(faceMatch(both,roster,'driver').id,'driver')
 assert.equal(faceMatch({count:1,faces:[{vector:vec(1),box:passenger}]},roster,'driver'),null)
})
test('late YOLO frames from a prior epoch or unconfirmed target never attributed',()=>{
 const live={valid:true,identityId:'driver',identityEpoch:9}
 const frame={metrics:{...live}}
 assert.equal(sameIdentityEpoch(frame,live,'driver',9),true)
 assert.equal(sameIdentityEpoch(frame,live,'driver',10),false)
 assert.equal(sameIdentityEpoch({metrics:{...live,identityId:'passenger'}},live,'driver',9),false)
 assert.equal(sameIdentityEpoch(frame,{...live,valid:false},'driver',9),false)
 assert.equal(sameIdentityEpoch(null,live,'driver',9),false)
})
test('passenger phone and mixed boundaries cannot become driver behavior',()=>{
 const region={x:.25,left:0,right:.45,identitySeparated:true,faceBox:{x:.25,y:.5,w:.20,h:.30},mouth:{x:.25,y:.55,size:.15}}
 const metrics={valid:true,faceCount:2,region,identityId:'driver'}
 const box=(en,x1,y1,x2,y2)=>({en,p:.99,x1,y1,x2,y2})
 const raw={w:100,h:100,boxes:[box('phone',22,43,30,55),box('phone',52,43,60,55),box('phone',41,43,49,55),box('hands_off',20,70,30,80)]}
 assert.equal(driverFrame(raw,metrics).boxes.length,1)
 assert.equal(driverFrame(raw,{...metrics,region:{...region,identitySeparated:false}}).boxes.length,0)
})
test('combined calibration identity requires express consent, both frontal stages and coherent observations',()=>{
 const off=calibrationIdentity(false,roster,'driver')
 assert.equal(off.canSample(0),false);assert.equal(off.accept(0,obs(),m),false);assert.equal(off.result(),null)
 const c=calibrationIdentity(true,roster,'driver')
 c.noteSample();assert.equal(c.accept(0,obs(),m),true);assert.equal(c.accept(0,obs(),m),true)
 assert.equal(c.result(),null)
 assert.equal(c.accept(1,obs(),m),false)
 assert.equal(c.accept(3,obs(),m),true);assert.ok(c.result())
 const wrong=calibrationIdentity(true,roster,'driver')
 wrong.noteSample();wrong.accept(0,obs(),m);wrong.accept(0,obs(),m);wrong.accept(3,obs(vec(1)),m)
 assert.equal(wrong.result(),null)
 const lost=calibrationIdentity(true,roster,'driver')
 lost.noteSample();lost.observe({...m,faceCount:2});assert.equal(lost.accept(0,obs(),m),false);assert.equal(lost.result(),null)
 const boxMismatch=calibrationIdentity(true,roster,'driver')
 assert.equal(boxMismatch.accept(0,obs(),{...m,region:{faceBox:{...box,x:.1}}}),false)
})
test('distinct driver enrollment, duplicate conflict and explicit verification states',()=>{
 const fresh=calibrationIdentity(true,roster,'new');fresh.noteSample()
 assert.equal(fresh.accept(0,obs(vec(0)),m),false);assert.equal(fresh.reason,'duplicate');assert.equal(fresh.result(),null)
 const distinct=calibrationIdentity(true,roster,'new');distinct.noteSample()
 assert.ok(distinct.accept(0,obs(vec(2)),m));assert.ok(distinct.accept(0,obs(vec(2)),m));assert.ok(distinct.accept(3,obs(vec(2)),m));assert.equal(distinct.result().vector[2],1)
 const multi=calibrationIdentity(true,roster,'new');multi.noteSample();multi.accept(0,obs(vec(2),2),m);assert.equal(multi.reason,'multiple');assert.equal(multi.result(),null)
 const old=[a,p('duplicate',vec(0))];assert.ok(duplicateIdentity(a,old));assert.equal(verificationStatus(obs(),old).kind,'ambiguous');assert.equal(faceMatch(obs(),old,'driver'),null)
 assert.equal(verificationStatus(obs(vec(2)),roster).kind,'unknown');assert.equal(verificationStatus(obs(vec(0),2),roster).kind,'multiple');assert.equal(verificationStatus(obs(vec(0),0),roster).kind,'no-face');assert.deepEqual(verificationStatus(obs(vec(1)),roster),{kind:'match',id:'passenger'})
})
test('pose-only continuity keeps gradual turns briefly, never substitutes people and never renews weak anchor',()=>{
 const track=poseContinuity(),profile={...m,yaw:18,pitch:0,roll:0,region:{faceBox:{...box}}},weak=obs(vec(2).map((x,i)=>i===0?.30:x))
 track.strong(profile,1000)
 assert.ok(track.candidate(weak,roster,'driver',1200));assert.ok(track.accept({...profile,yaw:31},1200))
 assert.ok(track.candidate(obs(vec(0),0),roster,'driver',1400));assert.ok(track.accept({...profile,yaw:43},1400))
 assert.equal(track.candidate(obs(vec(1)),roster,'driver',1600),null)
 assert.equal(track.candidate(obs(vec(2)),roster,'driver',1600),null)
 assert.equal(track.candidate(obs(vec(0),2),roster,'driver',1600),null)
 assert.equal(track.candidate(undefined,roster,'driver',1600),null)
 assert.equal(track.accept({...profile,yaw:80,region:{faceBox:{...box,x:.8}}},1600),false)
 assert.equal(track.accept({...profile,yaw:50,faceBlocked:true},1600),false)
 assert.equal(track.accept({...profile,yaw:50,faceCount:2},1600),false)
 for(let at=1600;at<=4000;at+=200){assert.ok(track.candidate(weak,roster,'driver',at));assert.ok(track.accept({...profile,yaw:48},at))}
 assert.equal(track.candidate(weak,roster,'driver',4200),null)
 track.reset();assert.equal(track.candidate(weak,roster,'driver',4400),null)
 track.strong(profile,5000);assert.equal(track.candidate(weak,roster,'driver',5800),null)
})
test('long scene-only pitch continuity supports both down/up, rejects frontal mismatch and interrupted motion',()=>{
 for(const sign of [1,-1]){
  const track=poseContinuity({graceMs:Infinity}),face={...m,yaw:0,pitch:sign*12,roll:0,region:{faceBox:{...box}}},weak=obs(vec(2).map((x,i)=>i===0?.30:x))
  track.strong(face,1000)
  assert.ok(track.candidate(weak,roster,'driver',1200));assert.ok(track.accept({...face,pitch:sign*25},1200))
  for(let at=1400;at<=8000;at+=200){assert.ok(track.candidate(at%400?weak:obs(vec(0),0),roster,'driver',at));assert.ok(track.accept({...face,pitch:sign*42},at))}
  assert.equal(track.candidate(obs(vec(1)),roster,'driver',8200),null)
  assert.equal(track.accept({...face,pitch:0,yaw:0},8200),false)
  assert.equal(track.accept({...face,pitch:sign*42,faceCount:2},8200),false)
  assert.equal(track.candidate(weak,roster,'driver',9000),null)
 }
})
test('realistic 170ms frame gap and profile shrink tolerate faster turn only with continuous pose evidence',()=>{
 const t=poseContinuity({graceMs:Infinity}),start={...m,yaw:18,pitch:0,roll:0,region:{faceBox:{x:.5,y:.5,w:.28,h:.35}}}
 const weak={count:1,faces:[{vector:vec(2).map((x,i)=>i===0?.08:x),box:{x:.56,y:.54,w:.17,h:.34}}]}
 t.strong(start,1000);assert.ok(t.candidate(weak,roster,'driver',1170))
 const profile={...start,yaw:62,region:{faceBox:{x:.53,y:.51,w:.16,h:.34}},eyeBlocked:true,issue:'眼部被遮挡'}
 assert.ok(t.accept(profile,1170));assert.equal(t.reason,'单脸位置、时间、姿态连续')
 assert.ok(t.candidate({count:0,faces:[]},roster,'driver',1335));assert.ok(t.accept({...profile,yaw:70},1335))
 assert.equal(t.candidate(obs(vec(1)),roster,'driver',1510),null);assert.match(t.reason,/其他已录入/)
 assert.equal(t.candidate({count:2,faces:[]},roster,'driver',1510),null)
 assert.equal(t.accept({...profile,yaw:75,region:{faceBox:{x:.83,y:.51,w:.16,h:.34}}},1510),false);assert.match(t.reason,/位置或尺度/)
 t.strong({...start,yaw:0},2000);assert.ok(t.candidate(weak,roster,'driver',2170));assert.equal(t.accept(profile,2170),false);assert.match(t.reason,/姿态延续/)
 assert.equal(t.candidate({count:0,faces:[]},roster,'driver',2900),null)
})