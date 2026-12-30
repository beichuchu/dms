import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectScene,maskEvidence,classifyView,visibilityRules,centralPresence,hasCentralPresence} from '../dms-fusion/visibility.js'
import {session,measure} from '../dms-fusion/engine.js'
function frame(w,h,overlay=null){
 const p=new Uint8ClampedArray(w*h*4)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const k=(y*w+x)*4,b=55+((x*19+y*17)%150),o=overlay?.(x/w,y/h);p[k]=o?o[0]:b;p[k+1]=o?o[1]:(b+55)%230;p[k+2]=o?o[2]:(b+80)%230;p[k+3]=255}
 return p
}
test('warm narrow near-lens finger requires connected changed texture and distinguishes clean background',()=>{
 const w=288,h=192,clean=frame(w,h),baseline=inspectScene(clean,w,h).cells
 const warm=(x,y)=>[170+Math.round(9*x),125+Math.round(5*y),111]
 const lens=frame(w,h,(x,y)=>Math.hypot((x-.015)/.20,(y-.52)/.36)<1?warm(x,y):null)
 const small=frame(w,h,(x,y)=>Math.hypot((x-.52)/.065,(y-.45)/.08)<1?warm(x,y):null)
 assert.equal(inspectScene(clean,w,h,baseline).issue,null)
 assert.equal(inspectScene(lens,w,h,baseline).issue,'摄像头被部分遮挡')
 assert.equal(inspectScene(lens,w,h,inspectScene(lens,w,h).cells).issue,null)
 assert.equal(inspectScene(small,w,h,baseline).issue,null)
})
test('central eye finger and nasal/oral finger distinguish from nearby hand',()=>{
 const w=100,h=80,shape={left:[{x:.25,y:.33},{x:.45,y:.33}],right:[{x:.55,y:.33},{x:.75,y:.33}],mouth:{x:.50,y:.60},x:.50,y:.44,rx:.30,ry:.34}
 const mask=new Uint8Array(w*h);mask.fill(3)
 function paint(x0,x1,y0,y1){mask.fill(3);for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)mask[y*w+x]=2;return maskEvidence(mask,w,h,shape)}
 const pupil=paint(32,39,23,30);assert.ok(pupil.eyeFinger);assert.equal(classifyView(null,pupil,true,1),'眼部被遮挡')
 const adjacent=paint(19,24,20,30);assert.equal(classifyView(null,adjacent,true,1),null)
 const nose=paint(43,57,35,46);assert.equal(classifyView(null,nose,true,1),'人脸被遮挡')
 assert.equal(classifyView('摄像头被部分遮挡',pupil,true,1),'摄像头被部分遮挡')
})
test('finger quality alerts use real dwell, reject brief exposure and stop on clear frame',()=>{
 for(const issue of ['摄像头被部分遮挡','眼部被遮挡','人脸被遮挡']){
  const t=session('本机摄像头'),limit=visibilityRules[issue][0]
  for(let at=0;at<limit;at+=100)measure(t,{valid:false,issue},at)
  assert.equal(t.events.length,0)
  measure(t,{valid:false,issue},limit);assert.equal(t.events.length,1);assert.equal(t.events[0].name,issue)
  measure(t,{valid:false},limit+100);assert.equal(t.visibility?.event??null,null)
 }
})
test('fresh central face or prominent head presence is not absence; hands alone do not qualify',()=>{
 assert.equal(centralPresence({face:.10,head:0,hand:0}),true)
 assert.equal(centralPresence({face:0,head:.18,hand:0},true),true)
 assert.equal(centralPresence({face:0,head:.25,hand:0}),true)
 assert.equal(centralPresence({face:0,head:.25,hand:.35}),false)
 assert.equal(centralPresence({face:0,head:0,hand:.5,cloth:.5}),false)
 assert.equal(centralPresence(null),false)
 assert.equal(hasCentralPresence({valid:false,faceCount:0,presenceHint:true}),true)
 assert.equal(hasCentralPresence({valid:false,faceCount:0,presenceHint:false}),false)
})
test('real extreme profile matrix with fresh visible face does not become full-face physical cover, either direction',()=>{
 const mask={face:.18,head:.21,hand:0,cloth:.55,eyeCover:.58,noseObstacle:.2,mouthObstacle:.2}
 for(const pose of [{yaw:-55,pitch:-25,roll:27},{yaw:61,pitch:-27,roll:-25}]){
  assert.equal(classifyView(null,mask,true,1,'人脸被遮挡',pose),null)
  assert.equal(classifyView('摄像头被部分遮挡',mask,true,1,'人脸被遮挡',pose),'摄像头被部分遮挡')
  assert.equal(classifyView(null,{...mask,hand:.12,noseHand:.8},true,1,null,pose),'人脸被遮挡')
  assert.equal(classifyView(null,{...mask,noseObstacle:.8,mouthObstacle:.8},true,1,null,pose),'人脸被遮挡')
  assert.equal(classifyView(null,{...mask,eyeFinger:true},true,1,null,pose),'眼部被遮挡')
  assert.equal(classifyView(null,null,true,1,'人脸被遮挡',pose),null)
 }
 assert.equal(classifyView(null,mask,true,1,'人脸被遮挡',{yaw:0,pitch:0,roll:0}),'人脸被遮挡')
 assert.equal(classifyView(null,null,true,1,'人脸被遮挡',{yaw:0,pitch:-44,roll:0}),null)
 assert.equal(classifyView(null,{...mask,hand:.18,noseHand:.8},true,1,null,{yaw:0,pitch:-44,roll:0}),'人脸被遮挡')
})