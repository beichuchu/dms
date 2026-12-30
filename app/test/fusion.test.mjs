// 模拟数据仅用于验证Fusion的规则、时序、归属和报告，不用于估计模型准确率
import test from 'node:test'
import assert from 'node:assert/strict'
import {session,measure,stats,videoFrames,totalTicks,observedTicks,selectDriver,flaggedMetrics,blank,demo} from '../dms-fusion/engine.js'
import {createBehaviorTracker,driverFrame} from '../dms-fusion/yolo.js'
import {cloudReport} from '../dms-fusion/cloud-report.js'
import {answerTrip,relativeTime} from '../dms-fusion/report-assistant.js'
import {aggregate} from '../dms-fusion/weekly.js'
import {reportDocument} from '../dms-fusion/report-export.js'
import {reference,calibrate} from '../dms-fusion/drivers.js'

const trip=()=>({...session('本机摄像头'),driverId:'A',id:1700000000000})
const face=(values={})=>({valid:true,ear:.32,mar:.12,pitch:0,yaw:0,roll:0,gaze:'前方',...values})
const box=(en='phone',x=50,p=.96)=>({en,p,x1:x-5,x2:x+5,y1:10,y2:18})
const frame=(at,boxes=[box()])=>({at,index:at/100,w:100,h:80,boxes,metrics:{...face(),at}})
const points=x=>[{x:x-.04},{x:x+.04}]

test('多人场景按中心位置选择，邻座中线内收，镜像顺序不影响结果',()=>{
 for(const faces of [[points(.81),points(.49),points(.18)],[points(.18),points(.49),points(.81)]]){
  const region=selectDriver(faces)
  assert.equal(region.index,1)
  assert.ok(region.left>.33&&region.left<.4&&region.right<.65&&region.right>.6)
  const result=driverFrame({w:100,boxes:[box('phone',78),box('drinking',51),box('smoking',24)]},face({region}))
  assert.deepEqual(result.boxes.map(x=>x.en),['drinking'])
  assert.equal(result.unassigned.length,2)
 }
})

test('无脸、只有侧边人脸或两个候选位置接近时不归属行为',()=>{
 for(const faces of [[],[points(.82)],[points(.43),points(.57)]]){
  const region=selectDriver(faces)
  assert.equal(region,null)
  assert.equal(driverFrame({w:100,boxes:[box()]},{valid:false,region}).boxes.length,0)
 }
})

test('已解码帧数不变时，播放时钟前进也不计新帧',()=>{
 let frames=2
 const video={readyState:2,videoWidth:640,currentTime:0,getVideoPlaybackQuality:()=>({totalVideoFrames:frames})}
 const source=videoFrames(video)
 assert.equal(source.next(),true)
 video.currentTime+=4
 assert.equal(source.next(),false)
 frames++
 assert.equal(source.next(),true)
 source.close()
})

test('无驾驶员时不评定为正常，不计算个人有效时长和周平均值',()=>{
 const t=trip()
 for(let i=0;i<11;i++)measure(t,{...blank(),yoloObserved:true},t.id+i*200)
 t.end=t.last.at
 assert.equal(t.last.level,'未判定')
 assert.equal(totalTicks(t),20)
 assert.equal(observedTicks(t),0)
 assert.equal(t.yoloValid,20)
 assert.equal(stats(t).ratio,'—')
 assert.equal(aggregate([t],'A',t.source).size,0)
 assert.equal(cloudReport(t).observedSeconds,0)
 assert.match(reportDocument(t),/0\.0 秒/)
})

test('闭眼持续时间按原始帧间隔计算，首个闭眼点不会直接报警',()=>{
 for(const gap of [100,200,500]){
  const t=trip()
  measure(t,face({ear:.08}),t.id)
  assert.equal(t.last.level,'观察中')
  for(let i=1;i<11;i++)measure(t,face({ear:.08}),t.id+i*gap)
  const event=t.events[0]
  assert.equal(event.at,t.id)
  assert.equal(event.triggerAt,t.id+1000)
  assert.equal(event.len,10*gap/100)
  assert.equal(t.valid,10*gap/100)
  assert.equal(t.risk,t.valid-10)
 }
})

test('低帧率下600个5Hz样本与非等间距记录均采用实际时间',()=>{
 const t=trip()
 for(let i=0;i<600;i++)measure(t,face(),t.id+i*200)
 assert.equal(t.n,600)
 assert.equal(t.valid,1198)
 assert.equal(totalTicks(t),1198)
 assert.equal(t.window.length,600)
 measure(t,face(),t.id+120210)
 assert.equal(totalTicks(t),1202.1)
 assert.equal(t.window.length,600)
})

test('停帧与人脸丢失会分段，缺测区间不会补算为闭眼',()=>{
 const t=trip()
 for(const offset of [0,400,800,1850,2250,2650])measure(t,face({ear:.09}),t.id+offset)
 measure(t,blank(),t.id+2750)
 measure(t,face({ear:.09}),t.id+2950)
 assert.equal(t.events.length,0)
 assert.equal(t.closed,0)
 assert.equal(t.valid,16)
 assert.ok(t.samples.some(m=>!m.valid))
})

test('闭眼由预警升级时保留初次确认、原图与首次证据',()=>{
 const t=trip()
 for(let i=0;i<100;i++)measure(t,face(),t.id+i*100)
 for(let i=100;i<=110;i++)measure(t,face({ear:.09}),t.id+i*100)
 const e=t.events[0]
 assert.equal(e.severity,'预警')
 e.ack=t.last.at;e.imageAt=e.triggerAt;e.image='data:image/jpeg;base64,AA=='
 const changes=[]
 for(let i=111;i<=125;i++)changes.push(...measure(t,face({ear:.09}),t.id+i*100))
 assert.equal(changes.length,1)
 assert.equal(t.events.length,1)
 assert.equal(e.severity,'高风险')
 assert.equal(e.warningAck,e.triggerAt)
 assert.equal(e.warningEvidence.imageAt,e.triggerAt)
 assert.equal(e.metrics.at,e.upgradedAt)
 assert.equal(e.ack,undefined)
 assert.equal(cloudReport(t).highRiskCount,1)
 assert.match(answerTrip(t,'总结本次行程').text,/高风险 1 次/)
})

test('并发高风险不能把单独的视线预警一并升级',()=>{
 const t=trip()
 for(let i=0;i<=12;i++)measure(t,face({gaze:'偏离',irisLeft:.68,irisRight:.68,eyeLeft:.31,eyeRight:.31,yoloAlerts:[{name:'手机使用',severity:'高风险'}]}),t.id+i*100)
 assert.equal(t.last.level,'高风险')
 assert.equal(t.events.find(e=>e.name==='视线离开').severity,'预警')
 assert.ok(flaggedMetrics(t).has('行为识别'))
 assert.match(answerTrip(t,'视线方向').text,/偏离/)
})

test('间歇命中、相同时间戳的旧结果和超时响应不能组成持续告警',()=>{
 for(const every of [3,4]){
  const tracker=createBehaviorTracker()
  for(let i=0;i<24;i++){
   const response=tracker.update(frame(200*i,i%every?[]:[box()]),i*200,i)
   assert.equal(response.added.length,0)
  }
 }
 const tracker=createBehaviorTracker()
 for(let i=0;i<20;i++){
  assert.equal(tracker.update(frame(0),i*200,i).added.length,0)
  assert.equal(tracker.update(frame(i*200),i*200+1050,i).added.length,0)
 }
})

test('单次漏检前后的时间不参与累计，第二次漏检清除跟踪',()=>{
 const tracker=createBehaviorTracker()
 for(let i=0;i<7;i++){
  const res=tracker.update(frame(i*200,i===3?[]:[box()]),i*200,i)
  assert.equal(res.added.length,0)
 }
 const response=tracker.update(frame(1400),1400,7)
 assert.equal(response.added[0].len,10)
 assert.equal(tracker.update(frame(1600,[]),1600,8).active.length,0)
 tracker.update(frame(1800,[]),1800,9)
 assert.equal(tracker.update(frame(2000),2000,10).active.length,0)
})

test('五类行为的触发与升级门限独立，缺少安全带框不触发事件',()=>{
 for(const [key,warning,high] of [['phone',1000,3000],['smoking',1000,3000],['drinking',1200],['hands_off',1000],['seatbelt']]){
  const tracker=createBehaviorTracker(),events=[]
  for(let i=0;i<=22;i++)events.push(...tracker.update(frame(i*200,i<20?[box(key)]:[]),i*200,i).added)
  if(!warning){assert.equal(events.length,0);continue}
  assert.equal(events.length,1)
  assert.equal(events[0].triggerAt,warning)
  assert.equal(events[0].upgradedAt,high)
 }
})

test('置信度、截图、指标与时间轴绑定同一升级帧，云端摘要不包含原图和姓名',()=>{
 const t=trip(),tracker=createBehaviorTracker()
 t.driverName='测试姓名'
 for(let i=0;i<=20;i++){
  const at=t.id+i*200
  const r=tracker.update(frame(at,[box('phone',i<15?45:60,i>15?.33:.96)]),at,i)
  t.events.push(...r.added)
  for(const e of [...r.added,...r.upgraded]){
   e.image='data:image/jpeg;base64,AA==';e.imageAt=at
  }
  if(i===6)t.events[0].ack=at
 }
 const e=t.events[0],report=cloudReport(t)
 assert.equal(e.confidence,.96)
 assert.equal(e.warningEvidence.box.x1,40)
 assert.equal(e.box.x1,55)
 assert.equal(e.warningEvidence.box.p,e.warningEvidence.confidence)
 assert.equal(e.metrics.at,e.imageAt)
 assert.equal(e.imageAt,t.id+3000)
 assert.equal(e.warningAck,t.id+1200)
 assert.equal(relativeTime(t,e),'00:03.0')
 assert.equal(report.events[0].offsetSeconds,3)
 assert.equal(report.events[0].detectionConfidencePercent,96)
 assert.doesNotMatch(JSON.stringify(report),/测试姓名|base64/)
 assert.match(answerTrip(t,'手机相关事件有几次？').text,/96%/)
})

test('周趋势仅合并同驾驶员、同来源的行程，时长按有效区间加权',()=>{
 const t=trip()
 for(const offset of [0,150,500])measure(t,face({fatigue:.2,distraction:.4}),t.id+offset)
 t.end=t.last.at
 const records=[t,{...t,source:'演示回放'},{...t,driverId:'B'}]
 const week=Array.from(aggregate(records,'A',t.source).values())[0]
 assert.equal(week.n,1)
 assert.equal(week.valid,5)
 assert.equal(week.f,20)
 assert.equal(week.d,40)
})

test('历史行程可继续查看，空观测不会拿旧版assessed冒充有效时长',()=>{
 const t={...trip(),timing:undefined,n:100,valid:0,assessed:100,events:[]}
 assert.equal(totalTicks(t),100)
 assert.equal(stats(t).ratio,'—')
 assert.equal(cloudReport(t).observedSeconds,0)
 assert.equal(observedTicks({...t,valid:80}),80)
})

test('演示回放和导出保留模拟数据标记，离线报告转义档案内容',()=>{
 const t={...trip(),source:'演示回放',driverName:'<script>test</script>'}
 for(let i=0;i<300;i++)measure(t,demo(i),t.id+i*100)
 t.end=t.last.at
 const html=reportDocument(t)
 assert.match(html,/模拟数据/)
 assert.doesNotMatch(html,/<script>test/)
 assert.ok(t.events.some(e=>e.name==='手持电话'))
 assert.ok(t.events.some(e=>e.name==='持续闭眼'))
})

test('个人校准按中位数取参考，使用个体化阈值与正视偏移',()=>{
 const base=reference([face({ear:.30}),face({ear:.32}),face({ear:.75})])
 const ref=calibrate([base,face({ear:.16}),face({mar:.8}),face({yaw:6}),face({yaw:-15})])
 assert.equal(ref.open,.32)
 assert.equal(ref.turn,21)
 const t=trip()
 measure(t,face({ear:.22,yaw:6,iris:.51}),t.id,ref)
 assert.equal(t.last.gaze,'无法判定')
 assert.equal(t.last.yaw,0)
 assert.equal(t.last.perclos,1)
})
