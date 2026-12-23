// Classify Chinese questions locally. Only a tool name may be returned, never observations.
const examples={
 compare:['跟上次相比怎么样','对比最近两次驾驶','上一次和这次哪个更危险','比之前好了吗','风险有没有改善','风险升高还是下降'],
 history:['历史驾驶记录','查看上次报告','上一次的情况','之前那次监控'],
 report:['生成本次驾驶报告','给我总结一下','这次开得怎么样','有什么改善建议','我需要注意什么','行程概况','驾驶表现如何'],
 events:['有什么风险','分析最近一次预警','预警原因是什么','触发了哪些事件','异常发生在几点','报警次数','哪次最长','风险时长占比','有没有危险行为'],
 metrics:['我的疲劳评分','现在状态如何','分心程度','实时检测指标','眼睛开合比','头部姿态','视线方向'],
 duration:['有效监测多久','开了多长时间','监测时长是多少','这趟开了多久']
}
function grams(q){
 const s=q.replace(/[？?，。\s]/g,'')
 return new Set(Array.from(s,(_,i)=>s.slice(i,i+2)).filter(g=>g.length===2))
}
const corpus=Object.entries(examples).flatMap(([label,qs])=>qs.map(q=>[label,grams(q)]))
export async function intent(q,model){
 if(model){
  const res=await fetch('/api/dms/agent/plan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q,tools:Object.keys(examples)}),signal:AbortSignal.timeout(8000)})
  if(!res.ok)throw Error()
  const {tool}=await res.json()
  if(!Object.hasOwn(examples,tool))throw Error()
  return tool
 }
 const features=grams(q)
 let top=.25,label=''
 for(const [name,words] of corpus){
  const score=[...features].filter(w=>words.has(w)).length/Math.sqrt(words.size*features.size)
  if(score>top){top=score;label=name}
 }
 return label
}
