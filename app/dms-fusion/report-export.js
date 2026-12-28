import {stats,totalTicks,observedTicks,evidenceAt} from './engine.js'

const escape = value => String(value ?? '').replace(/[&<>"']/g, character => (
  {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]
))
const dateTime = value => Number.isFinite(value) ? new Date(value).toLocaleString('zh-CN',{hour12:false}) : '—'
const seconds = value => Number.isFinite(value) ? (value / 10).toFixed(1) + ' 秒' : '—'
const severity = event => event.alert ? event.severity || (event.metrics?.level === '高风险' ? '高风险' : '预警') : '普通事件'
const safeImage = value => typeof value === 'string' && /^data:image\/(jpeg|png);base64,[a-z\d+/=]+$/i.test(value)

function trend(trip) {
  const samples=trip.samples?.filter(sample=>Number.isFinite(sample.n))??[]
  if(!samples.some(sample=>Number.isFinite(sample.f)||Number.isFinite(sample.d)))return ''
  const span=Math.max(1,totalTicks(trip)*100)
  const scorePath=key=>samples.map((sample,i)=>{
    const score=sample[key]
    if(!Number.isFinite(score))return ''
    const x=44+Math.min(1,Math.max(0,(sample.at-trip.id)/span))*724
    const y=116-Math.min(1,Math.max(0,score))*100
    return (Number.isFinite(samples[i-1]?.[key])?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)
  }).join(' ')
  return '<section class="trend"><h2>风险趋势</h2><p><span style="color:#365bd3">● 疲劳</span>　<span style="color:#af541f">● 分心</span></p>'+
    '<svg viewBox="0 0 780 132" role="img" aria-label="本次行程的疲劳与分心评分走势">'+
    [0,50,100].map(mark=>'<text x="4" y="'+(120-mark)+'" fill="#57677b" font-size="12">'+mark+'</text><path d="M44 '+(116-mark)+'H768" stroke="#dbe2eb"/>').join('')+
    '<path d="'+scorePath('f')+'" fill="none" stroke="#365bd3" stroke-width="2"/><path d="'+scorePath('d')+'" fill="none" stroke="#d87939" stroke-width="2"/></svg></section>'
}

export function reportFilename(trip) {
  const timestamp = new Date(trip.id).toLocaleString('sv-SE').replace(/[ :]/g,'-')
  const person = String(trip.driverCode || 'DMS').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,32)
  return '驾驶报告-' + person + '-' + timestamp
}

export function reportDocument(trip, driver) {
  const result = stats(trip)
  const events = [...trip.events].sort((a,b)=>evidenceAt(a)-evidenceAt(b))
  const images = []
  for(const e of events){
    if(safeImage(e.warningEvidence?.image))images.push({...e.warningEvidence,name:e.name,alert:true,severity:'预警'})
    if(e.alert&&safeImage(e.image))images.push(e)
  }
  const driverName = trip.driverName || driver?.name || '—'
  const driverCode = trip.driverCode || driver?.code || '—'
  const cards = [
    ['有效监测',seconds(observedTicks(trip))],
    ['预警及高风险',result.alerts + ' 次'],
    ['其中高风险',events.filter(e=>severity(e)==='高风险').length + ' 次'],
    ['风险时长占比',result.ratio]
  ]
  const risk=event=>event.alert?(severity(event)==='高风险'?'danger':'warning'):''
  const categories=new Map()
  for(const e of events)if(e.alert&&categories.get(e.name)!=='danger')categories.set(e.name,risk(e))
  const counts=Object.entries(result.counts).map(([name,value])=>{
    const level=categories.get(name)
    return '<span class="summaryCount '+(level||'')+'">'+escape(name)+' '+value+' 次'+(level?' · '+(level==='danger'?'高风险':'预警'):'')+'</span>'
  }).join(' ')||'本次行程无事件记录。'
  const rows = events.map(event => '<tr class="'+risk(event)+'"><td>'+escape(dateTime(evidenceAt(event)))+'</td><td>'+escape(event.name)+'</td><td>'+
    escape(severity(event))+'</td><td>'+seconds(event.len)+'</td><td>'+escape(event.reason||'—')+'</td><td>'+
    (event.ack?'已确认':'—')+'</td></tr>').join('')
  const evidence = images.map(event => '<figure class="'+risk(event)+'"><img alt="'+escape(event.name)+'关键帧" src="'+event.image+
    '"><figcaption>'+escape(event.name)+' · '+escape(severity(event))+' · '+escape(dateTime(evidenceAt(event)))+'</figcaption></figure>').join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(reportFilename(trip))}</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f6f8;color:#192635;font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif}
main{max-width:1020px;margin:24px auto;padding:34px;background:white;border:1px solid #e4e9ef;border-radius:12px}
header{padding-bottom:16px;border-bottom:3px solid #3b6ff5}h1,h2,p,figure{margin:0}h1{font-size:29px}h2{font-size:17px;margin:19px 0 8px}
header p,small{color:#57677b}.toolbar{display:flex;justify-content:flex-end;margin-bottom:14px}button{background:#3b6ff5;color:white;padding:8px 14px;border:0;border-radius:7px;font:inherit;cursor:pointer}
.summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:16px 0}.summary div{border:1px solid #e4e9ef;border-radius:8px;padding:9px}
.summary b{display:block;font-size:19px}table{width:100%;border-collapse:collapse;text-align:left}th,td{border-bottom:1px solid #e4e9ef;padding:6px;vertical-align:top}th{background:#f4f6f8}
.evidence{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.evidence img{display:block;width:100%;max-height:230px;object-fit:contain;background:#101721;border-radius:6px}
figure,.trend{break-inside:avoid}figcaption{font-size:12px}.trend svg{display:block;width:100%}.notes{padding-top:14px}footer{margin-top:20px;color:#57677b}
.summaryCount{display:inline-block;padding:4px 8px;margin:2px 4px 2px 0;border-radius:5px}
.warning{background:#fff1dc;color:#954000;--line:#dc7617}.danger{background:#ffebee;color:#ac1c2b;--line:#cd273c}
.summaryCount:is(.danger,.warning),tr:is(.danger,.warning) td:nth-child(2),tr:is(.danger,.warning) td:nth-child(3),figure figcaption{font-weight:700}
tr:is(.danger,.warning) td:first-child,.summaryCount:is(.danger,.warning),figure:is(.danger,.warning){border-left:4px solid var(--line)}
figure{padding:7px;border-radius:6px}figcaption{margin-top:5px}
@media(max-width:680px){main{margin:0;padding:15px}.summary{grid-template-columns:repeat(2,1fr)}.evidence{grid-template-columns:1fr}th,td{padding:4px}}
@page{size:A4;margin:15mm}@media print{body{background:white;font-size:10pt}main{margin:0;padding:0;border:0}.toolbar{display:none}.summary{grid-template-columns:repeat(4,1fr)}.evidence{grid-template-columns:repeat(2,1fr)}thead{display:table-header-group}tr,header,.summary{break-inside:avoid}h2{break-after:avoid}*{print-color-adjust:exact}}
</style></head><body><main><div class="toolbar"><button onclick="window.print()">打印或另存为 PDF</button></div>
<header><h1>驾驶监测报告</h1><p>驾驶员 ${escape(driverName)} · ${escape(driverCode)} · ${escape(trip.source)}${trip.source==='演示回放'?'（模拟数据）':''}${trip.interrupted?'（中断恢复）':''}</p><p>${escape(dateTime(trip.id))} 至 ${escape(dateTime(trip.end))}</p><p>总时长 ${seconds(totalTicks(trip))} · 未判定 ${seconds(Math.max(0,totalTicks(trip)-observedTicks(trip)))}${trip.source==='本机摄像头'&&trip.timing?' · 行为检测可用 '+seconds(trip.yoloValid):''}</p></header>
<div class="summary">${cards.map(([label,value])=>'<div><small>'+label+'</small><b>'+escape(value)+'</b></div>').join('')}</div>
${trend(trip)}
<h2>事件统计</h2><p>${counts}</p>
<h2>事件明细</h2>${rows?'<table><thead><tr><th>证据时间</th><th>事件</th><th>等级</th><th>持续</th><th>触发依据</th><th>处置</th></tr></thead><tbody>'+rows+'</tbody></table>':'<p>暂无事件。</p>'}
<h2>告警关键帧</h2>${evidence?'<div class="evidence">'+evidence+'</div>':'<p>本次行程没有已保存的告警关键帧。</p>'}
<section class="notes"><h2>驾驶建议</h2><p>${escape(result.advice)}</p></section>
<footer>DMS 驾驶安全中心 · 导出时间 ${escape(dateTime(Date.now()))}</footer></main></body></html>`
}
