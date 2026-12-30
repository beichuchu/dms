import test from 'node:test'
import assert from 'node:assert/strict'
import {answerPersonal,tripExposure,realHistory,personalQuestions} from '../dms-fusion/personal-history.js'
import {session} from '../dms-fusion/engine.js'
import {onlineTripPrompt,mergeAnalysis} from '../dms-fusion/assistant-presentation.js'
const stamp=(day,h)=>new Date(2026,11,day,h,0,0).getTime()
const trip=(id,day,h,n=1,high=0,source='本机摄像头')=>{
 const start=stamp(day,h)
 return {...session(source),driverId:id,driverName:'PRIVATE_'+id,id:start,end:start+3600000,valid:24000,risk:0,events:Array.from({length:n},(_,i)=>({name:i%2?'低头':'手机使用',alert:true,severity:i<high?'高风险':'预警',at:start+60000*(i+1),len:20,reason:'合成证据'}))}
}
const own=[trip('a',1,8,2,1),trip('a',2,8,3,2),trip('a',3,8,1,1),trip('a',4,20,2,0)]
const peers=[trip('b',1,8,1,0),trip('c',2,8,2,1),trip('d',3,8,3,1)]
const demo=trip('a',5,8,100,99,'演示回放'),active={...trip('a',6,8),end:undefined}
const all=[...own,...peers,demo,active]
const asks=i=>answerPersonal(all,'a',personalQuestions[i].question)
test('real history filters demos, ongoing, and other drivers; actual dates/times and editable evidence refs',()=>{
 assert.equal(realHistory(all,'a').length,4)
 const a=asks(0);assert.match(a.text,/共 4 趟/);assert.match(a.text,/240.0 分钟/);assert.match(a.text,/160.0 分钟/);assert.equal(a.tripRefs.length,4)
 assert.ok(a.tripRefs.every(t=>t.driverId==='a'))
 const worst=asks(2);assert.equal(worst.tripRefs.length,3);assert.equal(worst.tripRefs[0],own[1]);assert.equal(worst.evidence[0].trip,own[1])
 const improve=asks(3);assert.match(improve.text,/重复出现/);assert.ok(improve.evidence.every(x=>x.trip.driverId==='a'))
})
test('time bins and peer comparison use exposure, anonymized scope and minimum sample gate',()=>{
 const bins=asks(1);assert.match(bins.text,/06:00–12:00/);assert.match(bins.text,/120.0 分钟/);assert.match(bins.text,/不判定哪个时段更危险/)
 const peer=asks(4);assert.match(peer.text,/同组标准化率/);assert.match(peer.text,/本人匹配有效监测 120.0 分钟/);assert.equal(peer.evidence.length,0)
 const payload=JSON.stringify({report:peer.modelReport,question:peer.modelPrompt})
 assert.ok(!payload.includes('PRIVATE_'));assert.ok(!payload.includes('driverId'));assert.ok(!payload.includes('driverName'));assert.ok(!payload.includes('合成证据'))
 const few=answerPersonal([...own,...peers.slice(0,1)],'a','和其他司机相比怎么样')
 assert.match(few.text,/证据不足/);assert.equal(few.modelPrompt,null)
})
test('cross-band missing samples cannot fabricate time exposure, invalid zero durations handled',()=>{
 const t={...trip('a',6,5),end:stamp(6,7),valid:18000,samples:[]}
 assert.equal(tripExposure(t).seconds,null)
 const start=stamp(7,5),x={...trip('a',7,5),id:start,end:start+7200000,valid:72000,events:[],samples:Array.from({length:7201},(_,i)=>({at:start+i*1000,valid:true}))}
 const estimated=tripExposure(x);assert.equal(estimated.kind,'estimated');assert.equal(estimated.seconds.reduce((s,v)=>s+v,0),7200)
 const zero={...trip('a',8,8),end:stamp(8,8),valid:0,events:[]};assert.deepEqual(tripExposure(zero).seconds,[0,0,0,0])
 const sparse=answerPersonal([t],'a','什么时间段更危险');assert.match(sparse.text,/缺少该时段可核对有效时间/)
 assert.match(answerPersonal([demo],'a','何时驾车').text,/暂无/)
})

test('direct assistant prompt includes relative span, frequency and comparable risk without identifiers',()=>{
 const trips=asks(0),bins=asks(1)
 assert.match(trips.modelPrompt,/记录跨度4天，有记录4天/);assert.match(trips.modelPrompt,/末7天4趟、末30天4趟/);assert.match(trips.modelPrompt,/0\/3\/0\/1趟/)
 assert.match(bins.modelPrompt,/高危\/小时/);assert.match(bins.modelPrompt,/比较证据不足/)
 for(const a of [trips,bins,asks(2),asks(3),asks(4)]){assert.ok(a.modelPrompt.length<=500);assert.ok(!JSON.stringify({q:a.modelPrompt,r:a.modelReport}).includes('PRIVATE_'));assert.ok(!a.modelPrompt.includes('2026'));assert.match(a.modelPrompt,/直接给结论/)}
 const q=onlineTripPrompt('PRIVATE_A 在2026年12月1日08:13手机使用多少次？')
 assert.match(q,/手机相关事件|手机使用/);assert.match(q,/回答记录次数/);assert.doesNotMatch(q,/PRIVATE_A|2026|08:13/)
 const local='共4趟监测记录。\n详细记录A';assert.equal(mergeAnalysis(local,'无需补充。'),local)
 assert.equal(mergeAnalysis(local,'在线模型对匿名统计的解读（事实、日期和证据以本地统计为准）：\n共4趟监测记录。\n优先关注上午的手机告警。',{beforeDetails:true}),'共4趟监测记录。\n\n优先关注上午的手机告警。\n\n详细记录A')
})