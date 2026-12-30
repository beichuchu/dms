// Categorical session risk is separate from measured fatigue/distraction scores.
// Missing observations are unknown, never a fabricated zero or interpolated score.
const palette={normal:{text:'可观测',color:'#24866a',y:33},unknown:{text:'未判定／监测受限',color:'#7a879d',y:25},warning:{text:'预警',color:'#dc852d',y:15},danger:{text:'高风险',color:'#c83149',y:5}}
function status(sample){if(sample?.level==='高风险')return 'danger';if(sample?.level==='预警')return 'warning';return sample?.valid===true?'normal':'unknown'}
export function sessionRiskSegments(t,end=t?.end??t?.last?.at??t?.id){
 const start=t?.id;if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return []
 const points=(t.samples||[]).filter(x=>Number.isFinite(x.at)&&x.at>=start&&x.at<=end).slice().sort((a,b)=>a.at-b.at)
 const out=[]
 function append(from,to,level,quality=false){if(to<=from)return;const last=out.at(-1);if(last&&last.end===from&&last.level===level&&last.quality===quality)last.end=to;else out.push({start:from,end:to,level,quality})}
 let cursor=start
 for(let i=0;i<points.length;i++){
  const m=points[i],next=Math.min(end,points[i+1]?.at??end)
  if(m.at>cursor)append(cursor,m.at,'unknown')
  const observedEnd=Math.min(next,m.at+1200),level=status(m)
  append(m.at,observedEnd,level,!m.valid&&['warning','danger'].includes(level))
  append(observedEnd,next,'unknown');cursor=Math.max(cursor,next)
 }
 if(cursor<end)append(cursor,end,'unknown')
 return out
}
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const clock=at=>new Date(at).toLocaleTimeString('zh-CN',{hour12:false})
export function sessionRiskRibbon(t,end=t?.end??t?.last?.at??t?.id){
 const segments=sessionRiskSegments(t,end),span=Math.max(1,end-t.id)
 const x=at=>Math.max(0,Math.min(800,(at-t.id)/span*800)).toFixed(2)
 const content=segments.map((s,i)=>{const a=palette[s.level],previous=segments[i-1],left=x(s.start),right=x(s.end),title=a.text+(s.quality?'（监测质量）':'')+' '+clock(s.start)+'–'+clock(s.end);return '<g data-session-level="'+s.level+'" data-quality="'+s.quality+'"><title>'+escape(title)+'</title><rect x="'+left+'" y="0" width="'+Math.max(0,Number(right)-Number(left))+'" height="38" fill="'+a.color+'" opacity=".09"/>'+(previous?'<path d="M'+left+' '+palette[previous.level].y+'V'+a.y+'" stroke="#a5b2c3" stroke-width="1.4" vector-effect="non-scaling-stroke"/>':'')+'<path d="M'+left+' '+a.y+'H'+right+'" fill="none" stroke="'+a.color+'" stroke-width="2.8" '+(s.level==='unknown'||s.quality?'stroke-dasharray="5 3" ':'')+'vector-effect="non-scaling-stroke"/></g>'}).join('')
 return '<div class="sessionRiskRibbon"><div class="sessionRiskLegend"><b>会话风险状态</b><span style="color:#24866a">● 可观测</span><span style="color:#7a879d">┄ 未判定／受限</span><span style="color:#dc852d">● 预警</span><span style="color:#c83149">● 高风险</span></div><svg class="sessionRiskSvg" viewBox="0 0 800 38" preserveAspectRatio="none" role="img" aria-label="会话风险状态连续时间带；虚线表示监测质量或未判定，不是个人评分">'+content+'</svg><small>虚线为监测质量或未判定；上方个人疲劳、分心评分缺测不补值。</small></div>'
}