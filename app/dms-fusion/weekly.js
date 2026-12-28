import {observedTicks} from './engine.js'
function monday(at){
 const d=new Date(at)
 d.setHours(0,0,0,0)
 d.setDate(d.getDate()-(d.getDay()+6)%7)
 return +d
}
function offset(at,days){
 const d=new Date(at)
 d.setDate(d.getDate()+days)
 return +d
}
const md=at=>new Date(at).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})
const range=at=>md(at)+' – '+md(offset(at,6))

// Older reports stored transitions in addition to periodic samples. Weight by frame span.
function sums(t){
 if(t.scoreSums)return t.scoreSums
 let f=0,d=0,w=0
 t.samples.forEach((m,i)=>{
  const n=Math.min(10,(t.samples[i+1]?.n??t.n)-m.n)
  if(n<=0||!Number.isFinite(m.f)||!Number.isFinite(m.d))return
  f+=m.f*n;d+=m.d*n;w+=n
 })
 return w?{f:f*t.valid/w,d:d*t.valid/w}:null
}
export function aggregate(records,driverId,source){
 const weeks=new Map()
 for(const t of records){
  const assessed=observedTicks(t)
  if(!driverId||t.driverId!==driverId||t.source!==source||t.preview||!t.end||!(assessed>0))continue
  const totals=sums(t)
  if(!totals)continue
  const k=monday(t.id)
  const week=weeks.get(k)||{n:0,valid:0,assessed:0,eyeTicks:0,f:0,d:0,estimated:false}
  week.n++;week.valid+=assessed;week.assessed+=assessed;week.f+=totals.f
  week.eyeTicks+=totals.eyeTicks??assessed
  week.d+=totals.d*assessed/Math.max(assessed,t.assessed??0)
  if(!t.scoreSums)week.estimated=true
  weeks.set(k,week)
 }
 for(const w of weeks.values()){
  w.f=w.eyeTicks?100*w.f/w.eyeTicks:null;w.d=100*w.d/w.assessed
 }
 return weeks
}
export function weekly(root,records,driverId,trip,duration){
 const weeks=aggregate(records,driverId,trip.source)
 let active=monday(trip.id),end=active
 const latest=monday(Date.now()),first=Math.min(active,...weeks.keys())
 const info=w=>w?w.n+' 次行程 · 有效 '+duration(w.valid):'暂无有效记录'
 const num=v=>v==null?'—':v.toFixed(1)
 function draw(){
  const w=weeks.get(active),prev=weeks.get(offset(active,-7))
  function score(k,label,cls){
   const change=Number.isFinite(w?.[k])&&Number.isFinite(prev?.[k])?+(w[k]-prev[k]).toFixed(1):null
   const text=change===null?'暂无对比':change===0?'与上周持平':(change>0?'↑ +':'↓ ')+change.toFixed(1)+' 分'
   return '<div class="weekScore"><b class="'+cls+'">● '+label+'</b><strong>'+num(w?.[k])+'</strong><small>上周 '+num(prev?.[k])+'</small><span class="chip '+(change>0?'warn':change<0?'safe':'')+'">'+text+'</span></div>'
  }
  const bars=Array.from({length:6},(_,i)=>{
   const k=offset(end,(i-5)*7),v=weeks.get(k)
   const title=range(k)+' · '+info(v)+(v?' · 疲劳 '+num(v.f)+' · 分心 '+num(v.d):'')
   return '<button data-week="'+k+'" aria-pressed="'+(k===active)+'" title="'+title+'" aria-label="'+title+'"><span>'+(v?'<i style="height:'+(v.f??0)+'%"></i><i style="height:'+v.d+'%"></i>':'—')+'</span><small>'+md(k)+'</small></button>'
  }).join('')
  root.innerHTML='<div class="between"><div><h2>个人周趋势</h2><small>'+new Date(active).getFullYear()+' 年 · '+range(active)+'　'+info(w)+'</small></div><div class="row"><button data-step="-1" '+(active<=first?'disabled':'')+'>‹ 上周</button><button data-step="0">本周</button><button data-step="1" '+(active>=latest?'disabled':'')+'>下周 ›</button></div></div><div class="weekBody"><div>'+score('f','疲劳','legend')+score('d','分心','orangeText')+'</div><div class="weekBars">'+bars+'</div></div><small class="weekFoot">上周 '+range(offset(active,-7))+'　'+info(prev)+'<br>'+trip.source+' · 按行程开始日归入周一至周日，按有效监测时长加权。眼部被遮挡时暂停统计疲劳分值。分值 0–100，越低风险越小。'+(w?.estimated||prev?.estimated?'旧记录按采样点估算。':'')+'</small>'
 }
 root.onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  if(b.dataset.week)active=+b.dataset.week
  else active=+b.dataset.step?offset(active,7*Number(b.dataset.step)):latest
  if(active>end||active<offset(end,-35)||b.dataset.step==='0')end=active
  draw()
 }
 draw()
}
