import {visibilityTypes} from './visibility.js'
import {types} from './engine.js'
export const personalQuestions=[
 ['驾驶记录','我什么时候驾车？近期行程次数和驾驶时长是多少？'],
 ['危险时段','什么时间段更容易出现危险驾驶告警？'],
 ['最高风险行程','最危险的三次驾驶行程是什么？请列出时间和证据。'],
 ['个人改善','根据我反复出现的危险行为，应该如何改善驾驶习惯？'],
 ['同组司机对比','和其他司机相比，我的驾驶安全表现怎么样？']
].map(([label,question])=>({label,question}))
const categories=new Set([...types,'手机出现','视线偏离','安全带提醒','困倦','疲劳驾驶'])
const high=e=>(e.severity||e.metrics?.level)==='高风险'
const personal=e=>e?.alert&&categories.has(e.name)&&!visibilityTypes.includes(e.name)
const ref=(t,e,i)=>({trip:t,index:i,event:e})
const date=v=>new Date(v).toLocaleString('zh-CN',{hour12:false})
const min=s=>Number.isFinite(s)?(s/60).toFixed(1)+' 分钟':'未知'
const hour=s=>s/3600
const rate=(n,s)=>s>0?n/hour(s):null
const rateText=(n,s)=>Number.isFinite(rate(n,s))?rate(n,s).toFixed(2):'—'
const labels=['00:00–06:00','06:00–12:00','12:00–18:00','18:00–24:00']
const zeros=()=>[0,0,0,0]
const bin=at=>Math.floor(new Date(at).getHours()/6)
const finite=Number.isFinite
export function realHistory(all,driverId){
 if(driverId==null)return []
 const seen=new Set()
 return all.filter(t=>t?.source==='本机摄像头'&&!t.remote&&!t.preview&&String(t.driverId)===String(driverId)&&finite(t.id)&&finite(t.end)&&t.end>=t.id&&!seen.has(t.id)&&(seen.add(t.id),true)).sort((a,b)=>b.id-a.id)
}
const validSeconds=t=>t.timing&&finite(t.valid)&&t.valid>=0&&t.valid/10<=(t.end-t.id)/1000+.2?Math.min(t.valid/10,(t.end-t.id)/1000):null
function addInterval(out,start,end){
 let cursor=start
 while(cursor<end){
  const d=new Date(cursor);d.setHours((bin(cursor)+1)*6,0,0,0)
  const next=Math.min(end,d.getTime())
  if(!(next>cursor))break
  out[bin(cursor)]+=(next-cursor)/1000;cursor=next
 }
}
export function tripExposure(t){
 const valid=validSeconds(t),out=zeros()
 if(valid===null)return {seconds:null,kind:'missing'}
 if(t.end===t.id)return {seconds:out,kind:'exact'}
 const total=zeros();addInterval(total,t.id,t.end)
 const used=total.map((n,i)=>n>0?i:-1).filter(i=>i>=0)
 if(used.length===1){out[used[0]]=valid;return {seconds:out,kind:'exact'}}
 if(valid===0)return {seconds:out,kind:'exact'}
 // Samples are downsampled state/curve points. Only adjacent valid points under 1.6s
 // may estimate exposure. Require aggregate agreement with recorded exact valid time.
 const samples=(t.samples||[]).filter(x=>finite(x.at)).sort((a,b)=>a.at-b.at)
 for(let i=1;i<samples.length;i++){const a=samples[i-1],b=samples[i],gap=b.at-a.at
  if(a.valid===true&&b.valid===true&&gap>0&&gap<=1600)addInterval(out,Math.max(t.id,a.at),Math.min(t.end,b.at))
 }
 const sum=out.reduce((a,b)=>a+b,0)
 if(sum<valid*.85||sum>valid*1.05||sum<=0)return {seconds:null,kind:'missing'}
 return {seconds:out.map(x=>x*valid/sum),kind:'estimated'}
}
function row(t){
 const alerts=(t.events||[]).map((e,i)=>ref(t,e,i)).filter(x=>personal(x.event))
 const seconds=validSeconds(t),total=Math.max(0,(t.end-t.id)/1000),exposure=tripExposure(t)
 const count=zeros(),severe=zeros();let undated=0
 for(const x of alerts){const e=x.event;if(!finite(e.at)||e.at<t.id||e.at>t.end){undated++;continue}const h=bin(e.at);count[h]++;severe[h]+=Number(high(e))}
 const quality=(t.events||[]).filter(e=>e.alert&&visibilityTypes.includes(e.name)).length
 return {t,alerts,seconds,total,quality,high:alerts.filter(x=>high(x.event)).length,exposure,count,severe,undated}
}
const allRows=trips=>trips.map(row)
function aggregate(rows){
 const total=rows.reduce((s,r)=>s+r.total,0)
 const valid=rows.filter(r=>r.seconds!==null).reduce((s,r)=>s+r.seconds,0)
 const refs=rows.flatMap(r=>r.alerts),counts={}
 for(const x of refs)counts[x.event.name]=(counts[x.event.name]||0)+1
 return {total,valid,known:rows.filter(r=>r.seconds!==null).length,refs,counts,high:refs.filter(x=>high(x.event)).length,quality:rows.reduce((s,r)=>s+r.quality,0)}
}
function exposureRows(rows,i){
 return rows.filter(r=>r.exposure.seconds&&r.exposure.seconds[i]>0&&r.undated===0&&r.seconds!==null&&r.total>0&&r.seconds/r.total>=.5&&r.count.every((n,j)=>!n||r.exposure.seconds[j]>0))
}
function summarizeBins(rows){
 return labels.map((label,i)=>{
  const usable=exposureRows(rows,i),seconds=usable.reduce((s,r)=>s+r.exposure.seconds[i],0)
  return {label,i,seconds,usable:usable.length,estimate:usable.some(r=>r.exposure.kind==='estimated'),alerts:rows.reduce((s,r)=>s+r.count[i],0),high:rows.reduce((s,r)=>s+r.severe[i],0),matched:usable.reduce((s,r)=>s+r.count[i],0),matchedHigh:usable.reduce((s,r)=>s+r.severe[i],0),complete:!rows.some(r=>r.count[i]&&!usable.includes(r))}
 })
}
const priority=x=>Number(high(x.event))
const rankRefs=a=>a.slice().sort((x,y)=>priority(y)-priority(x)||(y.event.len??0)-(x.event.len??0)||(y.event.at??0)-(x.event.at??0))
const line=x=>date(x.event.at)+' · '+x.event.name+' · '+(high(x.event)?'高风险':'预警')+'；'+(x.event.reason||'无触发说明')
const advice={
 '持续闭眼':'困倦时在安全地点停车休息，避免继续驾驶。','哈欠':'确保充分休息，出现困倦信号时停车。','慢眨眼':'留意疲劳信号，必要时停车休息。','低头':'行驶前设置导航、行驶中保持视线关注道路。','仰头':'保持前方视野，检查坐姿及设备位置。','持续转头':'观察必要路况后及时回正视线。','视线离开':'行驶中保持视线关注道路，停车后处理其他事项。','手机使用':'行驶中不手持手机，停车后再处理消息。','手持电话':'避免边驾驶边手持电话。','吸烟':'停车后再处理吸烟等动作。','喝水':'安全停车后再饮水。','双手离盘':'避免不必要地使双手脱离方向盘。'
}
function adviceFor(name){return advice[name]||'回看真实证据，确认触发条件，再有针对性地调整习惯。'}
function requestedDay(q){
 const m=q.match(/(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})/)
 if(!m&&!/今天|昨天/.test(q))return null
 const d=new Date();if(m)d.setFullYear(+(m[1]||d.getFullYear()),+m[2]-1,+m[3]);else if(q.includes('昨天'))d.setDate(d.getDate()-1)
 return d.toDateString()
}
export function personalIntent(q){
 if(/其他.*司机|其他.*驾驶员|别的.*司机|别的.*驾驶员|其他人|别人|同组|平均水平|横向对比/.test(q))return 'peer'
 if(/时段|什么时间.*危险|什么时候.*危险|几点.*危险|几点.*风险|哪个时间|夜间.*风险/.test(q))return 'bins'
 if(/最危险|最严重|风险最高|高风险.*(?:哪次|几次|行程)/.test(q))return 'worst'
 if(/改善|改进|建议|习惯|怎么.*安全|如何.*安全|个人画像|总结.*驾驶/.test(q))return 'improve'
 if(/什么时候|何时|哪天|昨天|今天|驾驶记录|驾驶时间|驾车|开车|行程|驾驶时长|驾驶次数/.test(q))return 'trips'
 return null
}
// Only relative calendar coverage and coarse time buckets leave this computer.
function historyFrequency(rows){
 const dayNumber=timestamp=>{const d=new Date(timestamp);return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000}
 if(!rows.length)return {span:0,days:0,week:0,month:0,buckets:zeros()}
 const days=rows.map(r=>dayNumber(r.t.id)),last=Math.max(...days),first=Math.min(...days),buckets=zeros()
 for(const r of rows)buckets[bin(r.t.id)]++
 return {span:last-first+1,days:new Set(days).size,week:days.filter(d=>last-d<7).length,month:days.filter(d=>last-d<30).length,buckets}
}
function modelReport(rows){
 const a=aggregate(rows)
 return {source:'本机摄像头',observedSeconds:a.known===rows.length?a.valid:null,alertCount:a.refs.length,highRiskCount:a.high,totalEvents:a.refs.length,counts:a.counts,events:[],riskPercent:null}
}
function result(text,rows,kind,{evidence=[],tripRefs=[],context=''}={}){
 const prompts={trips:'解释匿名历史驾驶频次和时长，不能推测具体日期。',bins:'解释匿名分时段告警与监测曝光量，样本不足时不要下结论。',worst:'解释匿名行程风险排序原则和改善建议，不能推测具体行程。',improve:'根据匿名历史告警类别和次数，提出谨慎的驾驶改善建议。',peer:'解释匿名同来源同时间段的聚合对比，不能推断任何个体排名。'}
 const onlineTasks={trips:'请归纳驾驶记录的频率、集中时段与记录规律。',bins:'回答哪个时段需要重点关注，从可比的单位有效小时风险率或观察次数出发。',worst:'说明排序靠前的风险共性，以及优先回看或改进的行为。',improve:'按高风险和重复出现的行为给出可执行改善动作。',peer:'解读本人和匹配时段同组平均每有效小时告警率的差异。'}
 const frequency=historyFrequency(rows),coverage='记录跨度'+frequency.span+'天，有记录'+frequency.days+'天；截至末次记录，末7天'+frequency.week+'趟、末30天'+frequency.month+'趟。起始时段00–06/06–12/12–18/18–24时各'+frequency.buckets.join('/')+'趟。'
 const style='用自然简洁的中文直接给结论与1–2条有用发现或行动；本地已展示精确统计、日期和证据，不要逐项复述数字、写防御性前言或反复提示局限。只有影响回答的关键缺失才用一句说明。不把摄像头记录等同实际车辆行驶，不编造日期、事故或行为。若无新增见解，回答“无需补充”。'
 return {text,evidence:evidence.map(x=>({trip:x.trip,index:x.index})),tripRefs,modelReport:modelReport(rows),localPrompt:kind?('这是同一驾驶员多个历史行程的匿名聚合，而不是单次行程。'+prompts[kind]+context).slice(0,500):null,modelPrompt:kind?('任务：'+onlineTasks[kind]+' 这是多次本机摄像头监测的匿名聚合，而非单次。'+style+' 统计：'+coverage+context).slice(0,500):null}
}
export function answerPersonal(all,driverId,question){
 const trips=realHistory(all,driverId),rows=allRows(trips),kind=personalIntent(question)
 if(!kind)return result('全历史模式可询问驾驶时间、危险时段、最高风险行程、个人改善、匿名同组对比。若要查询某条告警，请选择单次行程。',rows,null)
 if(!rows.length)return result('该驾驶员暂无已结束的本机摄像头真实驾驶记录（演示及监控中数据不计入历史画像）。',rows,null)
 const agg=aggregate(rows)
 if(kind==='trips'){
  const day=requestedDay(question),picked=day?rows.filter(r=>new Date(r.t.id).toDateString()===day):rows,a=aggregate(picked)
  if(!picked.length)return result('所查日期没有该驾驶员的真实驾驶记录。',[],null)
  const frequency=historyFrequency(picked)
  return result('共 '+picked.length+' 趟真实行程，记录时长 '+min(a.total)+'，'+(a.known===picked.length?'有效监测 '+min(a.valid):'已知有效监测 '+min(a.valid)+'（'+a.known+'/'+picked.length+' 趟有可靠时长）')+'。记录覆盖 '+frequency.span+' 天，其中 '+frequency.days+' 天有记录。\n'+picked.slice(0,12).map(r=>date(r.t.id)+' 至 '+date(r.t.end)+'；行程 '+min(r.total)+'，有效 '+min(r.seconds)).join('\n')+(picked.length>12?'\n展示最近12趟，可通过行程报告查看更早记录。':''),picked,kind,{tripRefs:picked.slice(0,12).map(r=>r.t),context:'真实行程数 '+picked.length+'，记录分钟 '+(a.total/60).toFixed(1)+'，有效分钟 '+(a.valid/60).toFixed(1)+'，有效时长已知趟数 '+a.known+'。'})
 }
 if(kind==='bins'){
  const data=summarizeBins(rows),eligible=data.filter(b=>b.complete&&b.usable>=3&&b.seconds>=1800)
  const comparable=eligible.length>=2&&rows.every(r=>r.exposure.seconds&&r.undated===0)&&agg.quality===0
  const text=data.map(b=>b.label+'：观察到告警 '+b.alerts+'（高风险 '+b.high+'）；'+(b.seconds?'可核对有效时间 '+min(b.seconds)+(b.estimate?'（样本估计）':'')+'，对应告警 '+b.matched+' 次':'缺少该时段可核对有效时间')+(eligible.includes(b)?'，对应每有效小时 '+rateText(b.matched,b.seconds)+' 次':'（不作风险率比较）')).join('\n')
  const unknown=rows.reduce((s,r)=>s+r.undated,0)
  const note=comparable?'按可比时段单位有效小时高风险告警率排序，观测最高为 '+eligible.slice().sort((a,b)=>rate(b.matchedHigh,b.seconds)-rate(a.matchedHigh,a.seconds))[0].label+'；仅反映记录，不证明固有时段风险。':'缺测、画面质量或样本时长不足，不判定哪个时段更危险。'
  return result('按本机时间、6小时分段。仅实际危险驾驶相关告警；有效时长来自同段行程或与总有效时长核对的有效样本估计。\n'+text+(unknown?'\n另有 '+unknown+' 条缺少可核对时间。':'')+'\n'+note,rows,kind,{context:data.map(b=>b.label+' 告警'+b.alerts+'高危'+b.high+'有效分钟'+(b.seconds/60).toFixed(1)+(eligible.includes(b)?'对应告警/小时'+rateText(b.matched,b.seconds)+'高危/小时'+rateText(b.matchedHigh,b.seconds):'不可用于风险率比较')).join('；')+'。'+(comparable?'存在可比时段。':'比较证据不足。')})
 }
 if(kind==='worst'){
  const comparable=rows.filter(r=>r.seconds!==null&&r.seconds>=60&&r.total>0&&r.seconds/r.total>=.5&&r.alerts.length)
  const top=comparable.sort((a,b)=>rate(b.high,b.seconds)-rate(a.high,a.seconds)||rate(b.alerts.length,b.seconds)-rate(a.alerts.length,a.seconds)).slice(0,3)
  if(!top.length)return result('没有同时满足有效监测至少60秒、覆盖≥50%且记录到驾驶风险告警的行程，无法可靠排序。',rows,null)
  return result('按高风险告警/有效小时、再按全部驾驶风险告警/有效小时排序；只比较有效≥60秒且覆盖≥50%的行程。\n'+top.map((r,i)=>(i+1)+'｜'+date(r.t.id)+'；高风险 '+r.high+' 次／'+rateText(r.high,r.seconds)+' 次/有效小时；有效 '+min(r.seconds)+'，覆盖 '+(100*r.seconds/r.total).toFixed(0)+'%；主要证据：'+rankRefs(r.alerts)[0].event.name).join('\n')+(top.length<3?'\n只有 '+top.length+' 趟满足条件，未补造其余。':'')+'\n短行程告警率波动大，不是事故概率。',rows,kind,{tripRefs:top.map(r=>r.t),evidence:top.map(r=>rankRefs(r.alerts)[0]),context:'可比行程数 '+comparable.length+'；前三按高危/有效小时排序：'+top.map(r=>rateText(r.high,r.seconds)+'次/小时（'+rankRefs(r.alerts)[0].event.name+'），有效'+(r.seconds/60).toFixed(1)+'分钟').join('；')+'。'})
 }
 if(kind==='improve'){
  const grouped=new Map()
  for(const x of agg.refs){const g=grouped.get(x.event.name)||{name:x.event.name,items:[],tripIds:new Set(),high:0};g.items.push(x);g.tripIds.add(x.trip.id);g.high+=Number(high(x.event));grouped.set(g.name,g)}
  const recurrent=[...grouped.values()].sort((a,b)=>b.high-a.high||b.tripIds.size-a.tripIds.size||b.items.length-a.items.length).slice(0,3)
  if(!recurrent.length)return result('历史未记录危险驾驶相关告警；不能仅据此认定安全。建议保持专注、充足休息及可靠监测。',rows,kind)
  return result('在 '+rows.length+' 趟真实行程中，按高风险次数、出现行程数、告警次数优先改善：\n'+recurrent.map((g,i)=>(i+1)+'｜'+g.name+'：'+g.items.length+' 次（高风险 '+g.high+'），见于 '+g.tripIds.size+' 趟'+(g.tripIds.size<2?'（尚不能称为反复习惯）':'（重复出现）')+'。'+adviceFor(g.name)+'\n代表证据：'+line(rankRefs(g.items)[0])).join('\n')+(agg.quality?'\n另有 '+agg.quality+' 条监测质量告警，不等同于驾驶危险。':'')+'\n告警是检测信号，需结合真实证据复核。',rows,kind,{evidence:recurrent.map(g=>rankRefs(g.items)[0]),context:recurrent.map(g=>g.name+' '+g.items.length+'次，高危'+g.high+'次，'+g.tripIds.size+'趟').join('；')})
 }
 // Peer comparison: never return other driver's IDs, records, dates or per-driver details.
 const ids=[...new Set(all.filter(t=>t?.driverId!=null&&String(t.driverId)!==String(driverId)).map(t=>String(t.driverId)))],peers=ids.flatMap(id=>allRows(realHistory(all,id)))
 const pairs=[]
 for(let i=0;i<4;i++){
  const own=exposureRows(rows,i),other=exposureRows(peers,i),ownSeconds=own.reduce((s,r)=>s+r.exposure.seconds[i],0),peerSeconds=other.reduce((s,r)=>s+r.exposure.seconds[i],0)
  const n=new Set(other.map(r=>String(r.t.driverId))).size
  if(own.length<3||ownSeconds<1800||n<3||peerSeconds<1800)continue
  const self=own.reduce((s,r)=>s+r.count[i],0),selfHigh=own.reduce((s,r)=>s+r.severe[i],0),others=other.reduce((s,r)=>s+r.count[i],0),othersHigh=other.reduce((s,r)=>s+r.severe[i],0)
  pairs.push({i,ownSeconds,self,selfHigh,peerSeconds,peerRate:rate(others,peerSeconds),peerHigh:rate(othersHigh,peerSeconds)})
 }
 if(!pairs.length)return result('同组对比证据不足。要求同来源相同时段、自身至少3趟且有效≥30分钟、至少3位其他匿名司机且合计有效≥30分钟，且覆盖≥50%。不展示其他个人记录或作原始次数排名。',rows,null)
 const exposure=pairs.reduce((s,p)=>s+p.ownSeconds,0),self=pairs.reduce((s,p)=>s+p.self,0),selfHigh=pairs.reduce((s,p)=>s+p.selfHigh,0),peerRate=pairs.reduce((s,p)=>s+p.peerRate*p.ownSeconds/exposure,0),peerHigh=pairs.reduce((s,p)=>s+p.peerHigh*p.ownSeconds/exposure,0)
 return result('仅比较相同有效时段 '+pairs.map(p=>labels[p.i]).join('、')+'；本人匹配有效监测 '+min(exposure)+'。每时段至少3位其他匿名司机，按本人的时段暴露权重计算同组标准化率。\n全部驾驶风险：本人每有效小时 '+rateText(self,exposure)+' 次，同组 '+peerRate.toFixed(2)+' 次。\n高风险：本人 '+rateText(selfHigh,exposure)+' 次/小时，同组 '+peerHigh.toFixed(2)+' 次/小时。\n这不是个人排名或事故概率；未匹配时段、不同取景和漏检可能影响结果。',rows,kind,{context:'匹配时段自身有效分钟 '+(exposure/60).toFixed(1)+'，本人全部告警率 '+rateText(self,exposure)+'，匿名同组 '+peerRate.toFixed(2)+' 次/小时；高危率本人 '+rateText(selfHigh,exposure)+'，同组 '+peerHigh.toFixed(2)+'。'})
}
