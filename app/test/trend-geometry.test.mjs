import test from 'node:test'
import assert from 'node:assert/strict'
import {plotGeometry,unmarkedGaps,qualityMark,qualityMarkAt,gapLabel} from '../dms-fusion/trend-geometry.js'
import {reportDocument} from '../dms-fusion/report-export.js'
import {session,stats,samplePoint} from '../dms-fusion/engine.js'
test('original lines remain connected visually with marked leading middle trailing missingness',()=>{
 const samples=[{at:0,valid:false,f:null,d:null},{at:1000,valid:true,f:.2,d:.3},{at:2000,valid:true,f:.4,d:.6},{at:3000,valid:false,f:null,d:null},{at:4000,valid:true,f:.8,d:.7},{at:5000,valid:false,f:null,d:null}]
 const before=JSON.stringify(samples),bounds={start:0,end:6000,x0:0,x1:600}
 const g=plotGeometry(samples,'f',bounds)
 assert.equal(g.solid,'M100.00 80.00 L200.00 60.00 M400.00 20.00 ')
 assert.equal(g.bridge,'M0.00 80.00 L100.00 80.00 M200.00 60.00 L400.00 20.00 M400.00 20.00 L600.00 20.00 ')
 assert.equal(JSON.stringify(samples),before)
 assert.deepEqual(unmarkedGaps(samples,[],bounds),[{at:0,end:1000},{at:3000,end:4000},{at:5000,end:6000}])
})
test('all missing has no invented line; fatigue-only missing does not fabricate a camera absence',()=>{
 const all=[{at:0,valid:false,f:0,d:.9},{at:1000,valid:false}]
 assert.deepEqual(plotGeometry(all,'f',{start:0,end:2000}),{solid:'',bridge:'',measured:false})
 assert.deepEqual(unmarkedGaps([{at:0,valid:true,f:null,d:.2},{at:1000,valid:true,f:.5,d:.4}],[],{start:0,end:2000}),[])
})
test('quality event marker deduplicates gap and uses true onset; identity and pose distinct',()=>{
 const s=[{at:0,valid:true,f:.1,d:.2},{at:1000,valid:false},{at:4000,valid:true,f:.2,d:.3}]
 const e={name:'驾驶员身份未确认',detector:'监测质量',at:1500,triggerAt:3500,len:20}
 assert.equal(qualityMarkAt(e,3500),1500);assert.equal(qualityMark(e).color,'#e1243b')
 assert.equal(qualityMark({...e,name:'驾驶员身份观察受限'}).kind,'pose-exception')
 assert.deepEqual(unmarkedGaps(s,[e],{start:0,end:4000}),[])
 const t=session('本机摄像头');t.id=0;t.end=4000;t.samples=s.map((m,n)=>({...m,n}));t.events=[{...e,alert:true,severity:'预警'}];const original=JSON.stringify(t)
 const html=reportDocument(t)
 assert.match(html,/trend-gap/);assert.ok(html.includes(gapLabel));assert.match(html,/fill="#e1243b"/)
 assert.equal(JSON.stringify(t),original)
})
test('scene pose-only gap gets its own marker without adding samples or scores',()=>{
 const t=session('本机摄像头');t.id=0
 samplePoint(t,{at:0,valid:true,fatigue:.2,distraction:.3,level:'正常'},0,true)
 samplePoint(t,{at:1000,valid:false,identityPaused:true,behavior:'身份未确认 · 现场头姿监测',level:'未判定'},1,true)
 samplePoint(t,{at:2000,valid:true,fatigue:.3,distraction:.4,level:'正常'},2,true)
 assert.equal(t.samples.length,3);assert.equal(t.samples[1].f,null);assert.equal(t.samples[1].d,null);assert.equal(t.samples[1].observation,'pose-limited')
 assert.deepEqual(unmarkedGaps(t.samples,[],{start:0,end:2000}),[{at:1000,end:2000,kind:'pose-limited'}])
})