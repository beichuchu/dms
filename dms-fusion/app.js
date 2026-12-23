import {session,measure,demo,camera,loadFace,overlay,stats,types,flaggedMetrics} from './engine.js'
import {answerTrip,eventLevel,relativeTime} from './report-assistant.js'
import {cloudReport} from './cloud-report.js'
import {bindConnection,connectionMarkup,returnedReport} from './assistant-connection.js'
import {driverUI} from './drivers.js'
import {weekly} from './weekly.js'
import {createBehaviorTracker,createYoloClient,drawYolo,yoloEvidence} from './yolo.js'
import {reportDocument,reportFilename} from './report-export.js'
const $=q=>document.querySelector(q),id=k=>$('#'+k),html=(k,v)=>{if(id(k)&&id(k).innerHTML!==v)id(k).innerHTML=v}
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false}),date=t=>new Date(t).toLocaleDateString('zh-CN')+' '+clock(t)
const duration=n=>Math.floor(Math.round(n)/600)+' 分 '+(Math.round(n)%600/10).toFixed(1)+' 秒'
const fixed=(value,places=2)=>Number.isFinite(value)?value.toFixed(places):'—'
const metric=(o,flags,urgent)=>Object.entries(o).map(([k,v])=>'<div'+(flags?.has(k)?' class="flagged'+(urgent?' urgent':'')+'"':'')+'><small>'+k+'</small><b>'+esc(v)+'</b></div>').join('')
const btn=(label,action,cls='')=>'<button class="'+cls+'" data-action="'+action+'">'+label+'</button>'
const source=id('source'),video=$('video'),canvas=$('canvas'),ctx=canvas.getContext('2d')
let audioContext,soundOn=false,tones=[]
async function soundReady(){
 audioContext??=new AudioContext()
 await audioContext.resume()
}
function silence(){for(const tone of tones){try{tone.stop()}catch{}}tones=[]}
function alarmTone(high=false){
 if(!soundOn||audioContext?.state!=='running')return
 silence()
 const start=audioContext.currentTime
 const count=high?3:2,spacing=high?.19:.3,length=high?.13:.2
 for(let i=0;i<count;i++){
  const osc=audioContext.createOscillator(),gain=audioContext.createGain(),at=start+i*spacing
  osc.frequency.value=high?(i%2?1320:1100):740
  gain.gain.setValueAtTime(0,at)
  gain.gain.linearRampToValueAtTime(.12,at+.025)
  gain.gain.exponentialRampToValueAtTime(.001,at+length)
  osc.connect(gain).connect(audioContext.destination)
  osc.start(at);osc.stop(at+length+.02);tones.push(osc)
 }
}
id('alarmSound').onclick=async()=>{
 if(soundOn){soundOn=false;silence()}
 else{
  try{await soundReady();soundOn=true;alarmTone()}
  catch{notice('无法启用声音，请检查设备音频权限。');return}
 }
 id('alarmSound').textContent='预警声音：'+(soundOn?'开启':'关闭')
 id('alarmSound').setAttribute('aria-pressed',String(soundOn))
}
let s=session('本机摄像头',true),historyList=[],page,run=false,paused=false,filter=0,stream,timer,serial=0,review,db,player,chat=[],selected,yoloClient
source.selectedIndex=1
id('art').hidden=true
id('stage').insertAdjacentHTML('afterbegin','<div id="cameraWaiting">摄像头待启动 · 请确认驾驶员后启动监控</div>')
const names={live:'实时监控',analysis:'风险分析',drivers:'驾驶员管理',reports:'驾驶报告',agent:'AI 安全助手'}
$('nav').innerHTML=Object.entries(names).map(([key,name],i)=>'<a class="nav-item" title="'+name+'" href="#'+key+'"><span class="nav-icon">'+['◉','⌁','♙','▤','✧'][i]+'</span>'+name+'</a>').join('')
let driver=null,archive=[]
let reportDriverId='',reportDate='',reportTripId=null
let agentDriverId=null,agentTripId=null,agentFocus=null,inspectedTrip=null,agentModelReady=false
const oauthReturn=returnedReport()
const cloudPreferences={provider:'local',model:'',message:oauthReturn.message||''}
let returnedSelection=oauthReturn.selection
const previewData=structuredClone(s)
function activate(p){
 const changed=driver?.id!==p?.id
 driver=p
 historyList=p?archive.filter(t=>t.driverId===p.id):[]
 if(changed){
  resetAgent(null,null);review=selected=null;filter=0
  if(page==='drivers'){reportDriverId=p?String(p.id):'';reportDate='';reportTripId=null}
  for(const key of ['agent','reports','analysis','content'])html(key,'')
  s=historyList[0]||structuredClone(previewData)
  id('art').hidden=!s.preview&&s.source!=='演示回放'
  video.hidden=canvas.hidden=true
  ctx.clearRect(0,0,canvas.width,canvas.height)
 }
 notice('');route()
}
function removeData(key){
 if(!db)return false
 return new Promise(resolve=>{
  const tx=db.transaction('reports','readwrite'),store=tx.objectStore('reports')
  for(const t of archive)if(t.driverId===key)store.delete(t.id)
  tx.oncomplete=()=>{archive=archive.filter(t=>t.driverId!==key);resolve(true)}
  tx.onabort=()=>resolve(false)
 })
}
const drivers=driverUI({id,html,esc,btn,modal,notice,activate,current:()=>driver,busy:()=>run||source.disabled,removeData,begin})
id('identity').onclick=()=>drivers.confirm(false)
const open=indexedDB.open('fleetwise-driving',1)
open.onupgradeneeded=()=>open.result.createObjectStore('reports',{keyPath:'id'})
open.onsuccess=()=>{db=open.result;const req=db.transaction('reports').objectStore('reports').getAll();req.onsuccess=()=>{archive=req.result.reverse();historyList=driver?archive.filter(t=>t.driverId===driver.id):[];if(page==='reports'||page==='agent')route()}}
open.onerror=()=>notice('无法打开本机历史库。')
function notice(t){id('notice').textContent=t}
function route(){
 drivers.exit()
 clearInterval(player);player=null
 page=location.hash.slice(1);if(!Object.hasOwn(names,page))page='live'
 const topbar=document.querySelector('.topbar'),titleBox=id('heading').parentElement,controls=id('start').parentElement
 if(page==='live'){
  topbar.prepend(titleBox);topbar.append(controls)
 }else{
  document.querySelector('.page-heading').append(titleBox,controls)
 }
 id('detailTrigger').hidden=page!=='live'
 if(page!=='live'&&id('detailDrawer').matches(':popover-open'))id('detailDrawer').hidePopover()
 for(const key in names)id(key).hidden=key!==page
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+page))
 html('heading',page==='live'?'安全运营台':names[page]);html('crumb',names[page])
 html('description',({live:'实时跟踪驾驶员状态，结合关键指标复核风险事件。',analysis:'按时间回看监测指标，点击标记查看触发依据。',reports:'按驾驶行程查询监测结果，报告保存在本机浏览器。',agent:'只读查询监测数据与历史报告，不执行告警控制。'})[page])
 if(page==='drivers'){
  html('description','管理本机驾驶员档案，分别校准眼睛、嘴部和头部姿态。')
  drivers.manage()
 }
 if(page==='analysis')analysis(s)
 if(page==='reports')reports()
 if(page==='agent')assistant()
 render()
}
window.onhashchange=route
function cards(values){return values.map(([name,value],i)=>'<div class="summary-card"><span class="summary-icon '+['orange','blue','green','violet'][i]+'">'+['◔','◎','◫','◷'][i]+'</span><div><small>'+name+'</small><strong>'+value+'</strong></div></div>').join('')}
function chip(v,hot){return '<span class="chip '+(hot?'warn':'safe')+'">'+esc(v)+'</span>'}
const paths=(a,k,width)=>a.map((m,i)=>Number.isFinite(m[k])?(Number.isFinite(a[i-1]?.[k])?'L':'M')+(m.n/width*800).toFixed(2)+' '+(100-m[k]*100).toFixed(1):'').join(' ')
function chart(t,full=false){
 const width=Math.max(1,t.n-1),a=t.samples,step=Math.max(1,Math.ceil(a.length/800)),points=a.filter((_,i)=>i%step===0||i===a.length-1)
 return '<div class="between"><h2>风险趋势</h2><span class="legend">● 疲劳　<span class="orangeText">● 分心</span></span></div>'+
 (!a.length?'<div class="empty">等待有效观测</div>':'<div class="plot">'+[0,50,100].map(v=>'<label style="bottom:'+v+'%">'+v+'</label>').join('')+'<svg viewBox="0 0 800 100" preserveAspectRatio="none">'+['f','d'].map((k,i)=>'<path d="'+paths(points,k,width)+'" stroke="'+(i?'#ed925d':'#5075eb')+'" stroke-width="2" vector-effect="non-scaling-stroke" fill="none"/>').join('')+'</svg>'+t.events.map((e,i)=>'<button class="pin '+(e.alert?'hot':'')+'" title="'+esc(e.name)+' '+clock(e.at)+'" aria-label="'+esc(e.name)+' '+clock(e.at)+'" style="left:'+e.index/width*100+'%;bottom:'+Math.max(e.metrics.fatigue??0,e.metrics.distraction??0)*100+'%" data-action="'+(full?'point':'event')+i+'"></button>').join('')+'</div><div class="between scale">'+[0,.25,.5,.75,1].map(v=>'<small>'+clock(a[Math.round(v*(a.length-1))].at)+'</small>').join('')+'</div>')
}
function row(e,i,action='event'){
 return '<button class="event" data-action="'+action+i+'"><i class="'+(e.alert?'hot':'')+'"></i><span><b>'+esc(e.name)+'</b><small>'+clock(e.at)+'　·　'+(e.len/10).toFixed(1)+' 秒</small></span>'+chip(e.ack?'已确认':e.alert?e.severity||'预警':'普通事件',e.alert&&!e.ack)+' ›</button>'
}
function details(m){
 const behavior={'分心评分':fixed(m.distraction),'行为识别':m.behavior||'—'}
 return m.valid?{...behavior,'疲劳评分':fixed(m.fatigue),'EAR':fixed(m.ear,3),'MAR':fixed(m.mar,3),'PERCLOS':(100*m.perclos).toFixed(1)+'%','俯仰 / 偏航 / 侧倾':[m.pitch,m.yaw,m.roll].map(x=>Math.round(x)+'°').join(' / '),'视线方向':m.gaze}:m.yoloObserved||m.yoloAlerts?.length?behavior:{}
}
function render(){
 id('identity').textContent=driver?driver.name+' · '+driver.code+'　⌄':'选择驾驶员'
 id('identity').disabled=run||source.disabled||id('start').hidden
 id('cameraWaiting').hidden=run
 const m=s.last,a=stats(s),d=details(m),title=s.preview?'等待启动':run?paused?'已暂停':'监控中':'已结束'
 html('stamp',date(s.id)+'　 /　'+s.source+(s.preview?' · 30 秒示例':''));html('state','<i class="dot"></i>'+s.source+' · '+title)
 html('originName',s.source);html('start',run?'■　停止监控':'▶　启动监控');id('start').classList.toggle('stop',run)
 if(page==='analysis'&&review===s){updateAnalysis();return}
 if(page!=='live')return
 html('scores',cards([['疲劳评分',d.疲劳评分||'—'],['分心评分',d.分心评分||'—'],['闭眼占比 · PERCLOS',d.PERCLOS||'—'],['有效监测时长',duration(s.valid)]]))
 html('track',m.valid?'●　人脸跟踪中':'等待人脸');html('clock',title+'　'+clock(m.at||s.id))
 html('pose',m.valid?'俯仰 / 偏航 / 侧倾　'+d['俯仰 / 偏航 / 侧倾']:'无有效观测')
 html('latency',m.valid?(s.personalized?'个人校准 · ':'')+s.source+' · '+m.ms+' ms':'暂无数据');html('runtime',duration(s.n))
 id('pause').hidden=true
 html('pause',s.preview?'▶　播放示例':paused?'▶　继续回放':'Ⅱ　暂停回放')
 const currentRisks=!run?[]:s.remote&&m.valid?[
  ...(Array.isArray(m.activeAlerts)?m.activeAlerts:[]),
  ...s.events.filter(e=>e.alert&&e.at<=m.at&&e.at+e.len*100>m.at).map(e=>e.name)
 ]:[...Object.keys(s.active),...(m.yoloAlerts||[]).map(e=>e.name)]
 const frameRisks=[...new Set(currentRisks)]
 const frameAlert=id('frameAlert')
 frameAlert.hidden=!frameRisks.length
 frameAlert.dataset.level=m.level==='高风险'?'danger':'warning'
 html('frameAlert',frameRisks.length?'<span class="alertIcon" aria-hidden="true">!</span><div><strong>'+esc(frameRisks.join(' · '))+'</strong><small>'+(m.level==='高风险'?'高风险':'预警')+' · 请关注驾驶安全</small></div>':'')
 const evt=s.events.findLast(e=>e.alert&&!e.ack)
 html('level',chip(m.level||'未判定',Boolean(m.level&&m.level!=='正常')))
 if(evt)id('risk').dataset.alert=(evt.severity||evt.metrics.level)==='高风险'?'danger':'warning'
 else delete id('risk').dataset.alert
 html('risk','<div class="between"><b>'+(evt?'待确认 · '+esc(evt.name):'无待确认预警')+'</b>'+(evt?btn('确认已关注','ack'+s.events.indexOf(evt),'text-button'):'')+'</div><p class="muted">'+(evt?clock(evt.at)+'　'+esc(evt.reason):'请持续关注驾驶员状态。')+'</p>')
 html('tabs',['全部','预警记录','普通事件'].map((v,i)=>btn(v+' '+[s.events.length,a.alerts,s.events.length-a.alerts][i],'filter'+i,i===filter?'on':'')).join(''))
 html('feed',s.events.map((e,i)=>!filter||e.alert===(filter===1)?row(e,i):'').reverse().join('')||'<div class="empty">暂无符合条件的事件</div>')
 html('trend',chart(s))
 const overview=new Set(),flags=flaggedMetrics(s,overview),urgent=m.level==='高风险'
 html('quick',metric({'疲劳等级':!m.valid?'—':m.fatigue>=.8?'困倦':m.fatigue>=.5||overview.has('疲劳等级')?'需关注':'低','视线方向':m.gaze||'—','行为识别':m.behavior||'—','EAR / MAR':m.valid?d.EAR+' / '+d.MAR:'—'},overview,urgent))
 const observed=s.observed??Math.min(s.valid,s.n)
 const gazeUnknown=!m.valid||!m.gaze||['无法判定','未知','—'].includes(m.gaze)
 $('#detail summary').innerHTML='检测详情'+(flags.size?'<span>'+(urgent?'高风险':'预警')+' · '+flags.size+' 项异常</span>':'')
 html('metrics',metric({
  '眼睛开合比（EAR）':d.EAR||'—','嘴巴开合比（MAR）':d.MAR||'—','闭眼占比（PERCLOS）':d.PERCLOS||'—',
  '头姿':m.valid?'俯仰 '+m.pitch.toFixed(1)+'° / 偏航 '+m.yaw.toFixed(1)+'° / 侧倾 '+m.roll.toFixed(1)+'°':'—',
  '人脸':m.valid?'已跟踪':'未跟踪','有效观测':s.n?Math.round(100*observed/s.n)+'%':'—',
  '连续闭眼':m.valid?(s.closed/10).toFixed(2)+' 秒':'—','眨眼 / 慢眨眼':(a.counts.眨眼||0)+' / '+(a.counts.慢眨眼||0),
  '哈欠':(a.counts.哈欠||0)+' 次','视线偏离':gazeUnknown?'—':['前方','正视','未触发偏离'].includes(m.gaze)?'否':'是',
  '低头 / 仰头':m.valid?(m.pitch>20?'是 / 否':m.pitch< -20?'否 / 是':'否 / 否'):'—',
  '持续转头':!m.valid?'—':s.remote?(flags.has('持续转头')||m.sustainedTurn===true?'是':m.sustainedTurn===false?'否':'—'):(m['持续转头Frames']>=10?'是':'否')
 },flags,urgent))
 html('sideMetrics',id('metrics').innerHTML)
 html('detailCount',flags.size?flags.size+' 项异常':'')
 id('detailCount').classList.toggle('urgent',urgent)
 html('sideStatus',title+' · '+clock(m.at||s.id)+' · '+esc(m.level||'未判定'))

}
function modal(title,body){id('modalTitle').textContent=title;html('content',body);$('dialog').showModal()}
id('close').onclick=()=>$('dialog').close()

id('full').onclick=()=>id('stage').requestFullscreen().catch(()=>notice('当前窗口不支持全屏'))
id('marks').onchange=()=>{id('art').classList.toggle('clean',!id('marks').checked);ctx.clearRect(0,0,canvas.width,canvas.height)}
function evidence(t,e){
 const src=e.image
 return src&&/^data:image\/(jpeg|png);base64,/.test(src)?'<figure class="evidence"><img alt="'+esc(e.name)+'风险画面" src="'+esc(src)+'"><figcaption>'+esc(e.name)+' · '+date(e.imageAt||e.at)+' · '+(t.source==='演示回放'?'演示示意画面':'触发时画面')+'</figcaption></figure>':'<p class="muted">此事件未保存截图。</p>'
}
async function snapshot(mode){
 const c=document.createElement('canvas');c.width=640;c.height=360
 const draw=c.getContext('2d')
 if(mode===0){
  const image=new Image()
  image.src='cabin.svg';await image.decode()
  draw.drawImage(image,0,0,c.width,c.height)
 }else{
  if(mode===1)draw.drawImage(video,0,0,c.width,c.height)
  draw.drawImage(canvas,0,0,c.width,c.height)
 }
 return c.toDataURL('image/jpeg',.65)
}
function inspect(t,i){
 const e=t.events[i]
 inspectedTrip=t
 modal(e.name,evidence(t,e)+'<p>'+t.source+' · '+date(e.at)+'　持续 '+e.len/10+' 秒</p><p>'+esc(e.reason)+'</p><div class="metrics">'+metric(details(e.metrics))+'</div>'+(e.ack?'<p>已确认 · '+date(e.ack)+'</p>':e.alert&&t===s?btn('确认已关注','ack'+i,'primary'):'')+btn('定位到时间轴','locate'+i))
}
function persist(t){
 if(!t.driverId||t.driverId!==driver?.id)return
 if(!db)return notice('历史库不可用，请立即导出报告。')
 const tx=db.transaction('reports','readwrite');tx.objectStore('reports').put(t);tx.onabort=()=>notice('本机保存失败，请导出报告。')
}
async function acknowledge(i){
 const t=s,e=t.events[i];if(e.ack)return
 if(t.remote){
  try{const r=await fetch('/api/dms/events/'+encodeURIComponent(e.id)+'/ack',{method:'POST'});if(!r.ok)throw Error()}catch{return notice('后端未确认处置，记录未更改。')}
 }
 e.ack=Date.now();if(t.end)persist(t);$('dialog').close();render()
}

function analysis(t){
 clearInterval(player);player=null
 review=t
 html('analysis','<div class="panel stack"><div class="between"><h2>'+t.source+' · '+date(t.id)+'</h2><small>橙色为预警，绿色为普通事件</small></div><div id="plot"></div><input type="range" aria-label="指标时间轴" min="0" value="0" id="seek"><div class="between"><button id="replay">▶　回放指标</button><b id="reading"></b></div></div><section class="panel"><h2>事件时间轴</h2><div id="timeline"></div></section>')
 id('seek').oninput=reading
 id('replay').onclick=()=>{
  if(player){clearInterval(player);player=null;html('replay','▶　回放指标');return}
  if(+id('seek').value>=t.n-1)id('seek').value=0
  html('replay','Ⅱ　暂停');player=setInterval(()=>{const bar=id('seek');bar.value=+bar.value+1;reading();if(+bar.value>=t.n-1)id('replay').click()},100)
 }
 updateAnalysis()
}
function reading(){
 const n=+id('seek').value,m=review.samples.findLast(x=>x.n<=n)
 const e=review.events.filter(e=>e.index<=n&&(e.endIndex==null?n<e.index+e.len:n<=e.endIndex))
 html('reading',m&&n-m.n<10?clock(m.at)+'　疲劳 '+fixed(m.f)+'　分心 '+fixed(m.d)+'　'+esc(e.map(x=>x.name).join('、')):'无有效采样')
}
function updateAnalysis(){
 html('plot',chart(review,true));id('seek').max=Math.max(0,review.n-1);reading()
 html('timeline',review.events.map((e,i)=>row(e,i,'point')).reverse().join('')||'暂无事件')
}
function summary(t){
 const a=stats(t)
 return [t.source+' · '+date(t.id)+(t.preview?'（演示预览）':t.end?' 至 '+date(t.end):'（进行中）'),'有效监测 '+duration(t.assessed??t.valid)+'，预警 '+a.alerts+' 次，风险时长占比 '+a.ratio+'。',Object.entries(a.counts).map(([k,v])=>k+' '+v+' 次').join('，')||'暂无事件',a.advice].join('\n')
}
const driverReports=key=>archive.filter(t=>t.driverId!=null&&String(t.driverId)===String(key))
const reportProfile=t=>drivers.list().find(p=>String(p.id)===String(t.driverId))
function report(t){
 if(!t)return
 selected=t;reportTripId=t.id
 const a=stats(t)
 const name=t.driverName||reportProfile(t)?.name||'驾驶员'
 const exportOptions='<select id="reportFormat" aria-label="报告导出格式"><option value="print">打印 / PDF</option><option value="html">网页报告 HTML</option><option value="json">原始记录 JSON</option></select>'
 html('report','<div class="between"><h2>'+esc(name)+' · '+esc(t.source)+' · '+date(t.id)+'</h2><div class="row">'+btn('事件回放','historyReplay')+btn('让助手分析','analyzeReport')+exportOptions+btn('导出报告','export','primary')+'</div></div><div class="metrics">'+metric({'有效监测':duration(t.assessed??t.valid),'预警次数':a.alerts,'风险时长占比':a.ratio,'总采样时长':duration(t.n)})+'</div><div id="historyPlot">'+chart(t)+'</div><h3>分类次数</h3><div class="metrics">'+metric({...Object.fromEntries(types.map(k=>[k,0])),...a.counts})+'</div><h3>驾驶建议</h3><p class="answer">'+a.advice+'</p><small>风险占比按有效样本中的非正常等级统计。演示和本机估算仅供功能验证。</small>')
 id('report').insertAdjacentHTML('beforeend','<h3>风险画面记录</h3><div class="evidenceList">'+t.events.map((e,i)=>e.alert?'<button data-action="event'+i+'">'+evidence(t,e)+'</button>':'').join('')+'</div>')
 id('historyPlot').insertAdjacentHTML('beforebegin','<section class="weekly" aria-label="个人周趋势"></section>')
 weekly($('#report .weekly'),driverReports(t.driverId),t.driverId,t,duration)
 document.querySelectorAll('.history button').forEach(b=>b.classList.toggle('on',b.dataset.action==='report'+t.id))
}
function reports(){
 const profiles=drivers.list()
 if(!profiles.length){
  selected=null
  html('reports','<section class="panel stack driverEmpty"><h2>暂无驾驶员档案</h2><p>请先添加驾驶员，完成监控后即可在这里查看报告。</p><a href="#drivers">前往驾驶员管理</a></section>')
  return
 }
 if(!profiles.some(p=>String(p.id)===reportDriverId)){
  reportDriverId=String(driver?.id??profiles[0].id);reportTripId=null
 }
 const options=profiles.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' · '+esc(p.code)+'</option>').join('')
 html('reports','<div class="panel stack"><div class="row"><label>驾驶员 <select id="reportDriver">'+options+'</select></label><label>查询日期 <input type="date" id="day"></label>'+btn('全部日期','reset')+'</div><div style="grid-template-columns:minmax(0,2.5fr) minmax(200px,1fr)" class="workbench records"><div id="report" class="stack"></div><div class="history stack" id="list"></div></div></div>')
 id('reportDriver').value=reportDriverId
 id('day').value=reportDate
 id('reportDriver').onchange=()=>{
  reportDriverId=id('reportDriver').value;reportTripId=null;updateReports()
 }
 id('day').onchange=()=>{reportDate=id('day').value;updateReports()}
 updateReports()
}
function updateReports(){
 const items=driverReports(reportDriverId).filter(t=>!reportDate||new Date(t.id).toLocaleDateString('sv-SE')===reportDate)
 html('list',items.map(t=>btn(esc(t.source)+' · '+date(t.id)+'<small>'+duration(t.assessed??t.valid)+' 有效监测</small>','report'+t.id)).join(''))
 if(items.length)report(items.find(t=>t.id===reportTripId)||items[0])
 else{selected=null;html('report','<p class="empty">该驾驶员在所选日期没有报告。</p>')}
}
function download(t,format){
 if(!t)return
 const json=format==='json'
 const content=json?JSON.stringify({报告:summary(t),统计:stats(t),行程:t},null,2):reportDocument(t,reportProfile(t))
 const blob=new Blob([content],{type:json?'application/json':'text/html;charset=utf-8'})
 if(format==='print'){
  const preview=window.open('','_blank')
  if(!preview)return notice('浏览器拦截了打印预览。请允许弹出窗口，或选择下载 HTML。')
  preview.opener=null
  preview.document.write(content);preview.document.close()
  return
 }
 const link=document.createElement('a')
 const url=URL.createObjectURL(blob)
 link.href=url;link.download=reportFilename(t)+(json?'.json':'.html');link.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function resetAgent(driverId,tripId){
 agentDriverId=driverId;agentTripId=tripId;agentFocus=null;chat=[]
}
function agentTrips(){
 const key=agentDriverId??driver?.id
 const archiveForDriver=key==null?[]:driverReports(key)
 const active=!s.preview&&!s.end&&key!=null&&String(s.driverId)===String(key)?[s]:[]
 return [...active,...archiveForDriver]
}
function assistant(){
 if(returnedSelection&&db){
  resetAgent(returnedSelection.driverId??null,returnedSelection.tripId??null)
  returnedSelection=null
 }
 const trips=agentTrips()
 const t=trips.find(item=>item.id===agentTripId)||trips[0]
 if(!t){
  html('agent','<section class="panel stack driverEmpty"><h2>暂无可分析的驾驶记录</h2><p>完成一次监控后，可以在驾驶报告中打开助手。</p><div class="row"><a href="#reports">查看驾驶报告</a>'+btn('选择驾驶员','pick','primary')+'</div>'+connectionMarkup+'</section>')
  bindConnection(id('agentConnection'),cloudPreferences,{driverId:agentDriverId,tripId:agentTripId})
  return
 }
 if(agentTripId!==t.id){agentTripId=t.id;agentFocus=null;chat=[]}
 const name=t.driverName||reportProfile(t)?.name||driver?.name||'驾驶员'
 html('agent','<section class="panel stack"><div class="between"><h2>驾驶安全助手 · '+esc(name)+'</h2><span class="chip" id="agentMode">本地报告分析</span></div><div class="row"><label>分析行程 <select id="context">'+trips.map(item=>'<option value="'+item.id+'">'+esc(item.source)+' · '+date(item.id)+(item.end?'':'（监控中）')+'</option>').join('')+'</select></label>'+(agentDriverId!=null&&driver?btn('切回当前驾驶员','agentCurrent'):'')+'</div>'+connectionMarkup+'<div class="row">'+['这趟最值得回看哪次？','手机相关事件有几次？','和上次对比','总结本次行程'].map(q=>btn(q,'ask'+q)).join('')+'</div><div id="chat" class="chat stack" aria-live="polite"></div><form><input required maxlength="500" aria-label="提问" placeholder="询问事件、指标或历史变化"><button class="primary">发送</button></form></section>')
 const picker=id('context')
 picker.value=String(t.id)
 picker.onchange=()=>{agentTripId=Number(picker.value);agentFocus=null;chat=[];showChat()}
 $('#agent form').onsubmit=e=>{e.preventDefault();const input=$('#agent form input');ask(input.value);input.value=''}
 const badge=id('agentMode')
 fetch('/api/dms/assistant/status',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(status=>{
  if(!badge.isConnected)return
  agentModelReady=status?.ready===true
  badge.textContent=agentModelReady?'本地报告分析 · Qwen 可用':'本地报告分析'
 }).catch(()=>{if(badge.isConnected)agentModelReady=false})
 bindConnection(id('agentConnection'),cloudPreferences,{driverId:agentDriverId,tripId:agentTripId})
 showChat()
}
function showChat(){
 const panel=id('chat')
 if(!panel)return
 html('chat',chat.map(({question,text,evidence,label},i)=>'<div class="answer question">'+esc(question)+'</div><div class="answer"><small>'+esc(label)+'</small>\n'+esc(text)+
  (evidence.length?'<div class="row">'+evidence.map(({trip,index},j)=>{
   const event=trip.events[index]
   return btn('查看 '+relativeTime(trip,event)+' '+esc(event.name)+' · '+eventLevel(event),'agentEvidence'+i+'-'+j,'text-button')
  }).join('')+'</div>':'')+'</div>').join(''))
 panel.scrollTop=panel.scrollHeight
}
const modelQuestions={
 highest:'这趟最值得回看哪次？',recent:'最近一次预警是什么？',longest:'持续最长的告警是哪次？',
 compare:'和上次对比',summary:'总结本次行程',metrics:'最后一帧的指标',duration:'本次有效监测多久'
}
const cloudErrors={
 api_authorization_failed:'请检查 API Key 和模型访问权限',
 api_rate_or_quota:'请检查 API 额度和速率限制',
 missing_api_key:'请检查本机 API Key 配置',
 chatgpt_sign_in_required:'请重新登录 ChatGPT 并授权套餐用量',
 chatgpt_model_unavailable:'请在 ChatGPT 模型列表重新选择',
 chatgpt_models_unavailable:'无法读取 ChatGPT 可用模型',
 api_incomplete:'云端回答未完成',
 api_unreachable:'连接超时或服务不可用',
 api_refusal:'云端未返回可用回答'
}
async function cloudAnswer(entry,trip,previous,question,focus,provider){
 const response=await fetch('/api/dms/assistant/openai/answer',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({question,provider,model:provider==='chatgpt'?$('#chatGPTModels select')?.value:undefined,report:cloudReport(trip,focus),previous:cloudReport(previous,null,false)}),
  signal:AbortSignal.timeout(provider==='chatgpt'?85000:24500)
 })
 const result=await response.json()
 if(!response.ok)throw Error(cloudErrors[result.error]||'云端未返回可用回答')
 if(typeof result.answer!=='string'||!Array.isArray(result.evidence))throw Error('云端回答格式异常')
 if(!chat.includes(entry))return
 entry.text=result.answer
 entry.evidence=result.evidence.filter(i=>Number.isInteger(i)&&trip.events[i]).map(index=>({trip,index}))
 entry.label+=' · '+(provider==='chatgpt'?'ChatGPT':'OpenAI')+' '+result.model
 if(entry.evidence.length===1&&chat.at(-1)===entry)agentFocus=entry.evidence[0]
}
async function ask(raw){
 const question=raw.trim()
 if(!question||!id('chat'))return
 const trips=agentTrips()
 let trip=trips.find(t=>t.id===agentTripId)
 if(!trip)return
 const when=question.match(/(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})/)
 if(when||/昨天|今天/.test(question)){
  const day=new Date()
  if(when)day.setFullYear(+(when[1]||day.getFullYear()),+when[2]-1,+when[3])
  else if(question.includes('昨天'))day.setDate(day.getDate()-1)
  trip=trips.find(t=>new Date(t.id).toDateString()===day.toDateString())
  if(!trip){
   chat.push({question,text:'所查日期没有驾驶记录。',evidence:[],label:'驾驶报告'})
   return showChat()
  }
 }
 const previous=trips.find(t=>t.id<trip.id&&t.end&&t.source===trip.source)
 const provider=id('assistantProvider')?.value
 const focus=agentFocus
 const answer=answerTrip(trip,question,{previous,focus})
 if(answer.evidence.length===1)agentFocus=answer.evidence[0]
 const entry={question,...answer,label:trip.source+' · '+date(trip.id)}
 chat.push(entry)
 showChat()
 if(provider==='chatgpt'||provider==='api'){
  entry.text='正在请求 OpenAI 云端回答…';showChat()
  try{
   await cloudAnswer(entry,trip,previous,question,focus,provider)
   if(chat.includes(entry))showChat()
   return
  }catch(error){
   if(!chat.includes(entry))return
   entry.text=answer.text
   entry.label+=' · 已改用本地分析'
   entry.text='OpenAI 暂不可用，'+(error.name==='TimeoutError'?'请求超时':(error.message||'请检查连接'))+'。\n'+entry.text
   showChat()
   return
  }
 }
 if(!answer.needsIntent||!agentModelReady)return
 entry.text='正在用本地 Qwen 理解问题…';showChat()
 try{
  const response=await fetch('/api/dms/assistant/intent',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question}),
   signal:AbortSignal.timeout(7000)
  })
  if(!response.ok)throw Error()
  const {intent}=await response.json()
  if(!chat.includes(entry))return
  if(Object.hasOwn(modelQuestions,intent)){
   Object.assign(entry,answerTrip(trip,modelQuestions[intent],{previous}))
   entry.label+=' · Qwen 辅助理解'
   if(entry.evidence.length===1&&chat.at(-1)===entry)agentFocus=entry.evidence[0]
  }else entry.text=answer.text
 }catch{
  entry.text=answer.text
 }
 if(chat.includes(entry))showChat()
}
document.onclick=e=>{
 const b=e.target.closest('[data-action]');if(!b)return
 const k=b.dataset.action,i=Number(k.match(/\d+$/)?.[0])
 if(k.startsWith('user'))return drivers.action(k)
 if(k==='pick')return drivers.confirm(false)
 if(k==='startPersonal')return drivers.confirm(true)
 if(k.startsWith('filter')){filter=i;render()}
 if(k.startsWith('event'))inspect(page==='reports'?selected:s,i)
 if(k.startsWith('point')){if(player)id('replay').click();id('seek').value=review.events[i].index;reading();inspect(review,i)}
 if(k.startsWith('ack'))acknowledge(i)
 if(k.startsWith('ask'))ask(k.slice(3))
 if(k==='analyzeReport'&&selected){resetAgent(selected.driverId,selected.id);location.hash='agent'}
 if(k==='agentCurrent'){resetAgent(null,null);assistant()}
 if(k.startsWith('agentEvidence')){
  const [,message,event]=/^agentEvidence(\d+)-(\d+)$/.exec(k)||[]
  const ref=chat[message]?.evidence[event]
  if(ref){agentFocus=ref;inspect(ref.trip,ref.index)}
 }
 if(k.startsWith('report'))report(driverReports(reportDriverId).find(t=>t.id===i))
 if(k==='reset'){id('day').value='';id('day').onchange()}
 if(k==='export')download(selected,id('reportFormat').value)
 if(k.startsWith('locate')||k==='historyReplay'){
  const t=k.startsWith('locate')?inspectedTrip:selected
  if(!t)return
  $('dialog').close();window.history.pushState(null,'','#analysis');route();analysis(t)
  if(Number.isFinite(i)){id('seek').value=t.events[i].index;reading()}
  scrollTo(0,0)
 }
}

id('docs').onclick=()=>modal('DMS 接口与数据来源','<p>演示为合成信号和驾驶室示意图。本机摄像头同时运行 MediaPipe 人脸监测和 YOLOv8s 行为检测。手机使用、吸烟持续检出后独立预警或升级，风险报告保存对应关键帧。安全带是正向检出，未检出不会触发未系告警。仅供测试，不能替代车载预警。</p><p>本机与演示按 10 Hz 采样。PERCLOS 为最近最多 600 个有效样本中 EAR 低于闭眼阈值的比例。本机完成校准后使用睁眼与闭眼参考值的中点，默认阈值为 0.20。报告仅保存指标和事件，不保存视频。</p><h3>同源后端约定</h3><p>GET /api/dms/stream · 每 100 ms 拉取 JSON 快照，包含 frame（JPEG 数据地址）、points（像素坐标数组）、valid、ear、mar、pitch、yaw、roll、gaze、behavior、ms、fatigue、distraction、perclos（0–1）、level。</p><p>GET /api/dms/events?since=毫秒时间戳 · 返回事件数组，字段 id、at、name、reason、alert、duration（秒）、metrics（触发帧指标）。</p><p>POST /api/dms/events/:id/ack · 确认处置。服务不可用时不会切换到模拟数据。</p>')
async function get(path,signal){
 const r=await fetch('/api/dms/'+path,{signal,cache:'no-store'})
 if(!r.ok)throw Error('DMS 接口不可用（'+r.status+'）')
 return r.json()
}
function validate(m){
 if(!m||typeof m.valid!=='boolean'||m.valid&&(!['ear','mar','pitch','yaw','roll','fatigue','distraction','perclos','ms'].every(k=>Number.isFinite(m[k]))||!['behavior','gaze','level'].every(k=>typeof m[k]==='string')))throw Error('DMS 数据格式不符，请查看接口文档')
 return m
}
async function remote(t,token){
 const signal=AbortSignal.timeout(5000)
 const {frame,points,...m}=await get('stream',signal)
 validate(m)
 if(!/^data:image\/jpeg;base64,/.test(frame))throw Error('未收到 JPEG 画面')
 const image=new Image();image.src=frame;await image.decode()
 const events=t.n%10===0?await get('events?since='+t.id,signal):[]
 if(token!==serial)return
 canvas.width=image.width;canvas.height=image.height;ctx.drawImage(image,0,0)
 if(id('marks').checked)overlay(ctx,points||[])
 for(const e of events){
  if(t.events.some(x=>x.id===e.id)||e.at<t.id)continue
  if(e.id==null||!Number.isFinite(e.at)||!Number.isFinite(e.duration)||!validate(e.metrics).valid)throw Error('事件缺少触发数据')
  t.events.push({...e,index:Math.min(t.n,Math.max(0,Math.round((e.at-t.id)/100))),len:e.duration*10})
 }
 return m
}
function release(){
 clearTimeout(timer);serial++;stream?.getTracks().forEach(track=>track.stop());stream=null;video.srcObject=null
 yoloClient?.close();yoloClient=null
}
function stop(){
 silence();release();run=false;paused=false;source.disabled=false
 s.end=Date.now();s.preview=false;archive.unshift(s);historyList.unshift(s);persist(s)
 reportDriverId=String(s.driverId);reportDate='';reportTripId=s.id;selected=s
 location.hash='reports';if(page==='reports')reports()
 render()
}
async function begin(preview=false){
 if(!driver||run||source.disabled)return
 if(agentDriverId===null)resetAgent(null,null)
 if(soundOn){try{await soundReady()}catch{notice('提示音不可用。')}}
 notice('');const mode=source.selectedIndex,token=++serial
 source.disabled=id('start').disabled=true;html('start','正在连接…')
 const t=session(source.value,preview);t.remote=mode===2
 t.driverId=driver.id;t.driverName=driver.name;t.driverCode=driver.code
 t.personalized=mode===1&&!!driver.ref
 const behaviorTracker=mode===1?createBehaviorTracker():null
 try{
  let first
  if(mode===1){
   stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});video.srcObject=stream
   await Promise.all([video.play(),loadFace(false)])
   yoloClient=createYoloClient()
  }
  if(mode===2)first=await remote(t,token)
  if(token!==serial)return
  s=t;if(!t.remote)s.id=Date.now()
  run=true;paused=false;filter=0
  id('art').hidden=!!mode;video.hidden=mode!==1;canvas.hidden=!mode
  if(page!=='live')location.hash='live'
  async function tick(){
   if(serial!==token)return
   const before=performance.now()
   try{
    if(!paused){
     if(mode===1&&stream.getVideoTracks()[0].readyState==='ended')throw Error('摄像头已断开')
     const marks=id('marks').checked
     const m=mode===0?demo(t.n):mode===1?camera(video,ctx,marks,false):first||await remote(t,token)
     first=null;if(serial!==token)return
     const count=t.events.length
     const now=Date.now()
     let fresh, yoloEvents=[], upgrades=[]
     if(mode===1){
      yoloClient.sample(video)
      fresh=yoloClient.take()
      const latest=yoloClient.latest
      if(yoloClient.connection==='不可用')behaviorTracker.reset()
      const result=behaviorTracker.update(latest?fresh:null,now,t.n)
      yoloEvents=result.added;upgrades=result.upgraded
      m.yoloObserved=Boolean(latest)
      m.yoloAlerts=result.active.map(({name,severity})=>({name,severity}))
      const labels=latest?.boxes.map(b=>b.en==='seatbelt'?'检测到安全带':b.cn)
      m.behavior=latest?([...new Set(labels)].join('、')||'未检出行为'):(
       yoloClient.connection==='已连接'?'等待 YOLO 结果':'YOLO '+yoloClient.connection
      )
      if(marks)drawYolo(ctx,latest)
      t.events.push(...yoloEvents)
     }
     measure(t,m,now,t.personalized?driver.ref:null)
     for(const e of [...yoloEvents,...upgrades]){
      e.metrics={...m}
      if(upgrades.includes(e)&&e.ack){e.warningAck=e.ack;delete e.ack}
     }
     const pending=t.events.slice(count).filter(e=>e.alert)
     if(pending.length||upgrades.length)alarmTone(m.level==='高风险'||[...pending,...upgrades].some(e=>e.metrics?.level==='高风险'))
     if(pending.some(e=>e.detector!=='YOLO')){
      try{
       const image=await snapshot(mode)
       if(serial!==token)return
       for(const e of pending)if(e.detector!=='YOLO'){e.image=image;e.imageAt=m.at}
      }catch{notice('风险事件已记录，但本次画面截图失败。')}
     }
     if(fresh&&(yoloEvents.length||upgrades.length)){
      try{
       const image=await yoloEvidence(fresh)
       if(serial!==token)return
       for(const e of [...yoloEvents,...upgrades]){e.image=image;e.imageAt=fresh.at}
      }catch{notice('风险事件已记录，但本次画面截图失败。')}
     }
     if(t.n%3===1)render()
    }
    timer=setTimeout(tick,Math.max(0,100-(performance.now()-before)))
   }catch(err){notice('监控中断 · '+err.message);stop()}
  }
  tick()
 }catch(err){release();source.disabled=false;notice('未启动 · '+(mode===1?'请检查摄像头权限和模型加载。':'')+err.message);render()}
 finally{id('start').disabled=false}
}
id('start').onclick=()=>run?stop():drivers.confirm(true)
id('pause').onclick=()=>{if(!run){source.selectedIndex=0;drivers.confirm(true)}else{paused=!paused;render()}}
window.addEventListener('pagehide',()=>{drivers.exit();release()})
route()
