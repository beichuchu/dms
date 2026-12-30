import test from 'node:test';
import assert from 'node:assert/strict';
import {quickQuestions} from '../dms-fusion/quick-questions.js';
import {answerTrip} from '../dms-fusion/report-assistant.js';
import {session} from '../dms-fusion/engine.js';
const base=Date.UTC(2026,11,30,0,0),event=(name,at,len,severity='预警',extra={})=>({name,at:base+at,len,severity,alert:true,reason:'合成原因',...extra});
const trip={...session('本机摄像头'),id:base,end:base+60000,driverId:'fixture',valid:400,risk:80,events:[
 event('低头',1000,20),event('手机使用',4000,90,'高风险',{triggerAt:base+5000,upgradedAt:base+7000,confidence:.75,savedImage:true}),
 event('持续闭眼',15000,50,'高风险'),event('人脸被遮挡',22000,30),event('低头',42000,25)
]};
const previous={...trip,id:base-60000,end:base-1000,events:[event('低头',100,15)],valid:300,risk:40};
const answer=(i,t=trip,opts={previous,history:[previous]})=>answerTrip(t,quickQuestions[i].question,opts)
test('nine full questions route through actual report answer, evidence grounded',()=>{
 assert.equal(quickQuestions.length,9);assert.equal(new Set(quickQuestions.map(q=>q.question)).size,9)
 for(let i=0;i<9;i++){const a=answer(i);assert.ok(a.quick);assert.ok(a.text.length>20);for(const e of a.evidence)assert.ok(e.trip.events[e.index])}
 assert.deepEqual(answer(0).evidence.map(x=>x.index),[1,2,3])
 assert.match(answer(1).text,/危险行为 1 次/)
 assert.match(answer(2).text,/上次/)
 assert.match(answer(3).text,/优先级 1/)
 assert.match(answer(4).text,/无法自动裁定误报/)
 assert.match(answer(5).text,/2.0 秒/)
 assert.match(answer(6).text,/3.0 秒/)
 assert.match(answer(7).text,/历史行程/)
 assert.match(answer(8).text,/40.0 秒.*60.0 秒/)
})
test('missing records do not imply safe driving or fabricate durations',()=>{
 const empty={...trip,events:[],valid:0}
 for(let i=0;i<9;i++){const a=answer(i,empty,{previous:null,history:[]});assert.ok(a.text);assert.deepEqual(a.evidence,[])}
 assert.match(answer(0,empty).text,/不代表/)
 assert.match(answer(5,empty).text,/无法确定/)
 assert.match(answer(7,empty,{history:[]}).text,/无法判定/)
 assert.match(answer(8,empty).text,/不能全部归因/)
})