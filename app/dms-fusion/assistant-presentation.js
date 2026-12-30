import {reportScope} from './report-assistant.js'
import {quickQuestions} from './quick-questions.js'

// Exact dates, driver names and free-form personal details remain local.
export function onlineTripPrompt(question,{hasLocalAnswer=true}={}){
 const exact=quickQuestions.find(x=>x.question===question)?.question
 const {plan,filter,compare,history,time}=reportScope(question)
 const category=filter?.label
 let task=exact
 if(!task){
  if(compare)task='本次与上一次同来源记录相比，哪些风险有所变化？'
  else if(history)task='概括上一次同来源记录。'
  else if(time)task='说明本次有效监测时长和可见覆盖。'
  else if(/建议|改善|改进|先做什么|怎么.*安全/.test(question))task='基于本次记录，给出最值得优先改善的具体行动。'
  else if(/误报|核实|可靠|准确/.test(question))task='哪些记录值得回看证据核实，为什么？'
  else if(category)task='分析'+category+'，'+(/最长|最久/.test(question)?'指出持续最长的记录':/原因|为什么|触发/.test(question)?'解释已记录的触发线索':/多少|几次/.test(question)?'回答记录次数':'说明主要观察与改善方向')+'。'
  else if(/刚才|这条|那条|为什么|证据|原因|它/.test(question))task='解释当前聚焦的告警记录及其证据。'
  else if(plan==='metrics')task='解释本次可用检测指标及最值得留意的现象。'
  else if(plan==='events')task='概括本次主要风险及可核对的证据。'
  else task='概括本次监测最值得关注的风险和可执行改善。'
 }
 return task+' 用自然简洁的中文直接回答，结论在前，给有用发现和具体行动。'+(hasLocalAnswer?'精确统计和证据已在本地展示，不逐项复述；只补充新见解。':'直接按提供的数据回答。')+'不写免责声明或防御性前言，确有关键缺失只说明一次；不把监测记录等同于真实行驶，不推测未检出的行为。无新增内容可答“无需补充”。'
}

export function mergeAnalysis(local,interpretation,{beforeDetails=false}={}){
 const base=String(local??'').trim(),extra=String(interpretation??'').trim()
 if(!extra||/^无需补充[。！!\s]*$/.test(extra))return base
 const seen=new Set(base.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))
 const lines=extra.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!seen.has(x)&&!/^\s*(在线模型对匿名统计的解读|模型解读|本地Qwen解读)(?:[（(].*[）)])?[：:]?$/.test(x))
  if(!lines.length)return base
 if(beforeDetails&&base.includes('\n')){const first=base.indexOf('\n');return [base.slice(0,first),lines.join('\n'),base.slice(first+1)].filter(Boolean).join('\n\n')}
 return [base,lines.join('\n')].filter(Boolean).join('\n\n')
}