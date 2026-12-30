import {plotGeometry,qualityMark,qualityMarkAt,unmarkedGaps,gapLabel} from './trend-geometry.js'
import {session,measure,demo,camera,cameraPoseFallback,nextPoseMirror,loadPoseFallback,loadFace,warmFaceAssets,faceDevice,stats,types,flaggedMetrics,videoFrames,maxFrameGap,totalTicks,observedTicks,evidenceAt,blank} from './engine.js'
import {answerTrip,eventLevel,relativeTime} from './report-assistant.js'
import {quickQuestions} from './quick-questions.js'
import {onlineTripPrompt,mergeAnalysis} from './assistant-presentation.js'
import {personalQuestions,answerPersonal,realHistory} from './personal-history.js'
import {createAlertSound} from './alert-sound.js'
import {currentRiskState} from './current-risk.js'
import {anonymousMonitor,scenePoseEligible} from './anonymous-monitor.js'
import {cloudReport} from './cloud-report.js'
import {bindConnection,connectionMarkup,returnedReport} from './assistant-connection.js'
import {driverUI} from './drivers.js'
import {captureFrame,inspectFrame,verifiedFrame,template,stableIdentity,sameIdentityEpoch,faceMatch,verificationStatus,poseContinuity} from './identity-lock.js'
import {weekly} from './weekly.js'
import {createBehaviorTracker,createYoloClient,drawYolo,yoloEvidence,driverVisible} from './yolo.js'
import {createVisibility,pausedQuality,isQualityAlert,identityWarningEligible,poseObservationFallback,identityObservationState,hasCentralPresence} from './visibility.js'
import {reportDocument,reportFilename} from './report-export.js'
const $=q=>document.querySelector(q),id=k=>$('#'+k),html=(k,v)=>{if(id(k)&&id(k).innerHTML!==v)id(k).innerHTML=v}
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const clockFormat=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const clock=t=>clockFormat.format(t),date=t=>new Date(t).toLocaleDateString('zh-CN')+' '+clock(t)
const duration=n=>Math.floor(Math.round(n)/600)+' 分 '+(Math.round(n)%600/10).toFixed(1)+' 秒'
const fixed=(value,places=2)=>Number.isFinite(value)?value.toFixed(places):'—'
const metric=(o,flags,urgent)=>Object.entries(o).map(([k,v])=>'<div'+(flags?.has(k)?' class="flagged'+(urgent?' urgent':'')+'"':'')+'><small>'+k+'</small><b>'+esc(v)+'</b></div>').join('')
const btn=(label,action,cls='')=>'<button class="'+cls+'" data-action="'+action+'">'+label+'</button>'
const source=id('source'),video=$('video'),canvas=$('canvas'),ctx=canvas.getContext('2d')
const alertSound=createAlertSound({voiceUnavailable:()=>notice('本机中文警告音频不可用，仍播放风险提示音。'),audioBlocked:()=>notice('浏览器尚未启用声音，请重新开启预警声音或重新启动监控。')})
function silence(){alertSound.stop()}
const soundButton=id('alarmSound')
alertSound.restore(true)
// Sound starts enabled each page load; manual disabling lasts only for this open page.
function showSound(){
 soundButton.textContent='预警声音：'+(alertSound.enabled?'开启':'关闭')
 soundButton.setAttribute('aria-pressed',String(alertSound.enabled))
 soundButton.title=alertSound.enabled?'提示音及本机普通话警告录音':'点击开启提示音及本机普通话警告录音'
}
showSound()
soundButton.onclick=async()=>{
 soundButton.disabled=true
 try{
  if(alertSound.enabled)alertSound.disable()
  else await alertSound.enable()

  showSound()
 }catch{notice('无法启用预警声音，请检查设备音频或浏览器静音设置。')}
 finally{soundButton.disabled=false}
}
let s=session('本机摄像头',true),historyList=[],page,run=false,paused=false,filter=0,stream,timer,serial=0,review,db,player,chat=[],selected,yoloClient
let framesSeen,visibility,savingEvidence,stopping=false,identityAbort
const sourceLabel=t=>t.source==='演示回放'?'演示回放（模拟数据）':t.source
const interval=t=>Math.round(totalTicks(t)*100)
source.value='本机摄像头'
source.onchange=()=>render()
id('art').hidden=true
id('stage').insertAdjacentHTML('afterbegin','<div id="cameraWaiting">摄像头待启动 · 点击启动后自动验证驾驶员</div>')
const names={live:'实时监控',analysis:'风险分析',drivers:'驾驶员管理',reports:'驾驶报告',agent:'AI 安全助手'}
$('nav').innerHTML=Object.entries(names).map(([key,name],i)=>'<a class="nav-item" title="'+name+'" href="#'+key+'"><span class="nav-icon">'+['◉','⌁','♙','▤','✧'][i]+'</span>'+name+'</a>').join('')
let driver=null,archive=[]
let reportDriverId='',reportDate='',reportTripId=null
let agentDriverId=null,agentTripId=null,agentFocus=null,inspectedTrip=null,agentModelReady=false,agentEntryExplicit=false
const oauthReturn=returnedReport()
const cloudPreferences={provider:oauthReturn.message?'api':'qwen',connection:'chatgpt',model:'',message:oauthReturn.message||''}
let returnedSelection=oauthReturn.selection
const previewData=structuredClone(s)
function activate(p){
 const changed=driver?.id!==p?.id
 driver=p
 historyList=p?archive.filter(t=>t.driverId===p.id):[]
 if(changed){
  resetAgent(null,null);review=selected=null;filter=0
  reportDriverId=p?String(p.id):'';reportDate='';reportTripId=null
  for(const key of ['agent','reports','analysis','content'])html(key,'')
  s=historyList[0]||structuredClone(previewData)
  id('art').hidden=true
  video.hidden=canvas.hidden=true
  ctx.clearRect(0,0,canvas.width,canvas.height)
 }
 notice('');route()
}
function removeData(key){
 if(!db)return false
 return new Promise(resolve=>{
  const tx=db.transaction('reports','readwrite'),store=tx.objectStore('reports')
  // 按库中实际记录删除，避免首屏历史尚未读取完成时漏删
  store.openCursor().onsuccess=event=>{
   const cursor=event.target.result
   if(!cursor)return
   if(cursor.value.driverId===key)cursor.delete()
   cursor.continue()
  }
  tx.oncomplete=()=>{archive=archive.filter(t=>t.driverId!==key);resolve(true)}
  tx.onabort=()=>resolve(false)
 })
}
const drivers=driverUI({id,html,esc,btn,modal,notice,activate,current:()=>driver,busy:()=>run||source.disabled,removeData,begin,prepareMonitoring,
 viewReports(key){reportDriverId=String(key);reportDate='';reportTripId=null;location.hash='reports'}
})
id('identity').onclick=()=>drivers.confirm(false)
const open=indexedDB.open('fleetwise-driving',1)
open.onupgradeneeded=()=>open.result.createObjectStore('reports',{keyPath:'id'})
// 列表逐条读取，保留索引和统计数据。打开报告时才在内存中展开对应的关键帧
const pendingSave=new Map(),loading=new WeakMap()
let storageFailed=false
function stripImages(t){
 for(const e of t.events)for(const ref of [e,e.warningEvidence]){
  if(ref?.image){ref.savedImage=true;delete ref.image;t.imagesPending=true}
 }
}
async function hydrate(t){
 if(!t.imagesPending)return true
 if(loading.has(t))return loading.get(t)
 const job=new Promise(resolve=>{
  const request=db.transaction('reports').objectStore('reports').get(t.id)
  request.onsuccess=()=>{
   const record=request.result
   if(!record||record.driverId!==t.driverId)return resolve(false)
   for(const [i,e] of t.events.entries()){
    const source=record.events[i]
    if(e.savedImage){e.image=source.image;delete e.savedImage}
    if(e.warningEvidence?.savedImage){
     e.warningEvidence.image=source.warningEvidence?.image;delete e.warningEvidence.savedImage
    }
   }
   delete t.imagesPending
   resolve(true)
  }
  request.onerror=()=>resolve(false)
 })
 loading.set(t,job)
 const ok=await job
 loading.delete(t)
 if(!ok)notice('关键帧读取失败，请重新打开报告。')
 return ok
}
open.onsuccess=()=>{
 db=open.result
 const records=[]
 const req=db.transaction('reports').objectStore('reports').openCursor(null,'prev')
 req.onsuccess=()=>{
  const cursor=req.result
  if(cursor){
   const t=cursor.value
   if(!t.end){t.end=t.checkpointAt??t.last.at??t.id;t.interrupted=true}
   delete t.checkpointAt
   stripImages(t);records.push(t);cursor.continue();return
  }
  const local=new Set(archive.map(t=>t.id))
  archive.push(...records.filter(t=>!local.has(t.id)&&!(run&&s.id===t.id)))
  historyList=driver?archive.filter(t=>t.driverId===driver.id):[]
  if(driver&&!run&&s.preview)s=historyList[0]||s
  if(page==='reports'||page==='agent'||page==='analysis')route();else render()
 }
 req.onerror=()=>notice('历史报告读取失败。')
 for(const t of pendingSave.values())writeRecord(t)
 pendingSave.clear()
}
open.onerror=()=>{storageFailed=true;notice('无法打开本机历史库，请手动导出报告。')}
function notice(t){id('notice').textContent=t}
function route(){
 drivers.exit()
 clearInterval(player);player=null
 const previousPage=page;page=location.hash.slice(1);if(!Object.hasOwn(names,page))page='live'
 if(previousPage!==page&&page==='reports'&&driver){reportDriverId=String(driver.id)} 
 if(previousPage!==page&&page==='agent'){if(!agentEntryExplicit)resetAgent(null,null);agentEntryExplicit=false}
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

 if(page==='drivers'){

  drivers.manage()
 }
 if(page==='analysis')analysis(s)
 if(page==='reports')reports()
 if(page==='agent')assistant()
 render()
}
window.onhashchange=route
function cards(values){return values.map(([name,value],i)=>'<div class="summary-card"><span class="summary-icon '+['orange','blue','green','violet'][i]+'">'+['◔','◎','◫','◷'][i]+'</span><div><small>'+name+'</small><strong>'+value+'</strong></div></div>').join('')}
function chip(v,hot){return '<span class="chip '+(['未判定','观察中','未监控'].includes(v)?'unknown':hot?'warn':'safe')+'">'+esc(v)+'</span>'}
// 共享毫秒时间轴，低帧率和断流也按真实位置绘制
const percent=(t,at)=>Math.min(100,Math.max(0,(at-t.id)/Math.max(1,interval(t))*100))
const trendBounds=t=>({start:t.id,end:t.id+interval(t)})
function chartLines(t){
 const a=t.samples,step=Math.max(1,Math.ceil(a.length/800))
 const state=m=>[m?.valid!==false,Number.isFinite(m?.f),Number.isFinite(m?.d)].join('/')
 const points=a.filter((m,i)=>i%step===0||i===a.length-1||state(m)!==state(a[i-1])||state(m)!==state(a[i+1]))
 const lines=['f','d'].map((k,i)=>{const g=plotGeometry(points,k,trendBounds(t)),color=i?'#ed925d':'#5075eb'
  return '<path class="trend-solid" d="'+g.solid+'" stroke="'+color+'" stroke-width="2" vector-effect="non-scaling-stroke" fill="none"/><path class="trend-gap" d="'+g.bridge+'" stroke="'+color+'" stroke-width="2" stroke-dasharray="4 4" opacity=".55" vector-effect="non-scaling-stroke" fill="none"><title>'+gapLabel+'</title></path>'
 }).join('')
 const marks=unmarkedGaps(a,t.events,trendBounds(t)).map(r=>r.kind==='pose-limited'?'<rect class="pose-gap-onset" x="'+(percent(t,r.at)*8-3).toFixed(2)+'" y="94" width="6" height="6" fill="#8254be"><title>身份未确认 · 现场头姿监测（非个人评分）</title></rect>':'<line class="gap-onset" x1="'+(percent(t,r.at)*8).toFixed(2)+'" x2="'+(percent(t,r.at)*8).toFixed(2)+'" y1="91" y2="100" stroke="#64758a" stroke-width="2" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"><title>缺测起点 · 具体原因未记录（非个人风险）</title></line>').join('')
 return lines+marks
}
function chartPin(t,e,i,full=false){
 const mark=qualityMark(e),at=qualityMarkAt(e,evidenceAt(e))
 const label=esc(mark?.label||e.name)+' '+clock(at)
 const value=Math.max(e.metrics?.fatigue??0,e.metrics?.distraction??0)
 const cls=mark?.kind==='identity-exception'?' identityException':mark?.kind==='pose-exception'?' poseException':mark?' qualityException':''
 return '<button class="pin '+(e.alert?'hot':'')+cls+'" data-risk="'+(mark?.kind||riskStyle(e))+'" title="'+label+'" aria-label="'+label+'" style="left:'+percent(t,at)+'%;bottom:'+(mark?0:value*100)+'%" data-action="'+(full?'point':'event')+i+'"></button>'
}
const chartScale=t=>[0,.25,.5,.75,1].map(v=>'<small>'+clock(t.id+v*interval(t))+'</small>').join('')
function chart(t,full=false){
 const heading='<div class="between"><h2>风险趋势</h2><span class="legend">● 疲劳　<span class="orangeText">● 分心</span>　<span class="gapLegend">┄ '+gapLabel+'</span></span></div>'
 if(!t.samples.length&&!t.events.length)return heading+'<div class="empty">等待有效观测</div>'
 const pins=t.events.map((e,i)=>chartPin(t,e,i,full)).join('')
 return heading+'<div class="plot">'+[0,50,100].map(v=>'<label style="bottom:'+v+'%">'+v+'</label>').join('')+'<svg viewBox="0 0 800 100" preserveAspectRatio="none">'+chartLines(t)+'</svg>'+pins+'</div><div class="between scale">'+chartScale(t)+'</div>'
}
const riskStyle=e=>!e.alert?'':eventLevel(e)==='高风险'?'danger':'warning'
function row(e,i,action='event'){
 return '<button class="event" data-risk="'+riskStyle(e)+'" data-action="'+action+i+'"><i class="'+(e.alert?'hot':'')+'"></i><span><b>'+esc(e.name)+(isQualityAlert(e)?' · 监测质量':'')+'</b><small>'+clock(evidenceAt(e))+'　·　'+(e.len/10).toFixed(1)+' 秒</small></span>'+chip(e.alert?eventLevel(e):'普通事件',e.alert)+' ›</button>'
}
// 缓存只属于当前实时页面，不能随行程写入历史库。长行程保留全部事件和可点击标记
let liveView
function refreshLiveEvents(t){
 const feed=id('feed'),trend=id('trend')
 const reset=liveView?.trip!==t||liveView.feed!==feed||liveView.trend!==trend||t.events.length<liveView.rows.length
 if(reset)liveView={trip:t,feed,trend,rows:[]}
 const cache=liveView
 const replaceList=reset||cache.filter!==filter
 const replacePlot=reset||(!cache.plot&&(t.samples.length>0||t.events.length>0))
 const show=e=>!filter||e.alert===(filter===1)
 if(replaceList){
  feed.innerHTML=t.events.map((e,i)=>show(e)?row(e,i):'').reverse().join('')||'<div class="empty">暂无符合条件的事件</div>'
  cache.filter=filter
 }
 if(replacePlot){
  trend.innerHTML=chart(t)
  cache.plot=trend.querySelector('.plot')
  cache.pins=Array.from(trend.querySelectorAll('.pin'))
 }
 let moved=false
 for(let i=0;i<t.events.length;i++){
  const e=t.events[i],prev=cache.rows[i],at=qualityMarkAt(e,evidenceAt(e))
  const marker=!prev||prev.at!==at||prev.severity!==e.severity
  if(!marker&&prev.len===e.len&&prev.severity===e.severity)continue
  cache.rows[i]={at,len:e.len,severity:e.severity}
  if(!replaceList&&show(e)){
   if(prev)feed.querySelector('[data-action="event'+i+'"]').outerHTML=row(e,i)
   else{
    feed.querySelector('.empty')?.remove()
    feed.insertAdjacentHTML('afterbegin',row(e,i))
   }
  }
  if(!replacePlot&&cache.plot&&marker){
   if(prev){
    const pin=cache.pins[i]
    pin.outerHTML=chartPin(t,e,i)
    cache.pins[i]=cache.plot.querySelector('[data-action="event'+i+'"]')
   }else{
    cache.plot.insertAdjacentHTML('beforeend',chartPin(t,e,i))
    cache.pins.push(cache.plot.lastElementChild)
   }
   moved=true
  }
 }
 // 指标每秒新增采样点。状态变化、预警触发与升级时立即对齐曲线、证据和标签
 const latest=t.samples.at(-1)
 if(!replacePlot&&cache.plot&&(moved||cache.latest!==latest||cache.end!==t.end)){
  cache.plot.querySelector('svg').innerHTML=chartLines(t)
  trend.querySelector('.scale').innerHTML=chartScale(t)
  cache.pins.forEach((pin,i)=>{pin.style.left=percent(t,cache.rows[i].at)+'%'})
 }
 cache.latest=latest;cache.end=t.end
}
function details(m){
 const behavior={'分心评分':fixed(m.distraction),'行为识别':m.behavior||'—'}
 return m.valid?{...behavior,'疲劳评分':fixed(m.fatigue),'EAR':fixed(m.ear,3),'MAR':fixed(m.mar,3),'PERCLOS':Number.isFinite(m.perclos)?(100*m.perclos).toFixed(1)+'%':'—','俯仰 / 偏航 / 侧倾':[m.pitch,m.yaw,m.roll].map(x=>Math.round(x)+'°').join(' / '),'视线方向':m.gaze}:m.behavior||m.yoloObserved||m.yoloAlerts?.length?behavior:{}
}
function render(){
 id('identity').textContent=driver?driver.name+' · '+driver.code+'　⌄':'选择驾驶员'
 id('identity').disabled=run||source.disabled||id('start').hidden
 const preparing=source.disabled&&!run
 id('cameraWaiting').hidden=run||preparing
 id('cameraWaiting').textContent='摄像头待启动 · 点击启动后自动验证驾驶员'
 const m=s.last,a=stats(s),d=details(m),title=preparing?'模型加载中':s.preview?'等待启动':run?paused?'已暂停':m.poseOnly?'侧脸连续跟踪 · 仅头姿':m.identityPaused?(anonymousLive?(anonymousLive.poseFallback?'身份未确认 · 现场头姿监测':'身份未确认 · 同一轨迹现场监测'):'身份未确认 · 已暂停个人监控'):'监控中':'已结束'
 const origin=s.preview?source.value:sourceLabel(s)
 html('stamp',date(s.id)+'　 /　'+esc(origin));html('state','<i class="dot"></i>'+esc(origin)+' · '+title)
 html('originName',esc(origin));html('start',preparing?'■　取消启动':run?'■　停止监控':'▶　启动监控');id('start').classList.toggle('stop',run||preparing)
 if(page==='analysis'&&review===s){updateAnalysis();return}
 if(page!=='live')return
 html('scores',cards([['疲劳评分',d.疲劳评分||'—'],['分心评分',d.分心评分||'—'],['闭眼占比 · PERCLOS',d.PERCLOS||'—'],['有效监测时长',duration(s.valid)]]))
 html('track',preparing?'摄像头已连接 · 正在加载检测模型':m.poseOnly?'侧脸连续跟踪 · 暂仅检测头姿':m.identityPaused?(anonymousLive?(anonymousLive.poseFallback?'身份未确认 · 现场头姿监测':'身份未确认 · 同一轨迹现场监测'):m.issue==='侧脸观察受限'?'侧脸观察受限 · 请恢复正脸':m.issue==='驾驶员身份观察受限'?'身份观察受限 · 请恢复可验证姿态':'身份未确认 · 暂停个人监控'):m.stalled?'视频停帧':m.issue?'画面待复核':m.valid?(s.source==='演示回放'?'30秒循环':'●　人脸跟踪中'):m.faceCount?'请将驾驶员置于画面中央':'等待人脸');html('clock',title+'　'+clock(run&&m.stalled?Date.now():m.at||s.id))
 html('pose',anonymousLive&&Number.isFinite(anonymousLive.last?.yaw)?'现场匿名头姿　'+[anonymousLive.last.pitch,anonymousLive.last.yaw,anonymousLive.last.roll].map(x=>Math.round(x)+'°').join(' / '):m.poseOnly?'仅头姿　'+[m.pitch,m.yaw,m.roll].map(x=>Math.round(x)+'°').join(' / '):m.valid?'俯仰 / 偏航 / 侧倾　'+d['俯仰 / 偏航 / 侧倾']:'无有效观测')
 const latency=[]
 if(m.segmentation==='不可用')latency.push('遮挡分割不可用')
 if(yoloClient?.coverReady===false)latency.push('口罩复核不可用')
 const rates=run&&framesSeen?framesSeen.rates(Date.now()):null
 id('fps').hidden=!(run&&framesSeen)
 if(!id('fps').hidden){
  id('fps').textContent=rates?'输入 '+rates.input.toFixed(1)+' · 处理 '+rates.processed.toFixed(1)+' FPS':'帧率统计中'
 }
 if(s.personalized)latency.push('个人校准')
 if(s.source==='演示回放')latency.push('模拟采样 · 10 Hz')
 else if(!m.stalled&&Number.isFinite(m.ms))latency.push('人脸 '+m.ms+' ms')
 if(run&&yoloClient&&!m.stalled){
  const connection=yoloClient.connection
  const device=yoloClient.latest?.device
  const chip=device?(device==='cpu'?'CPU · ':'GPU · '):''
  latency.push('YOLO '+(connection==='已连接'?chip+yoloClient.latency+' ms · '+yoloClient.rate.toFixed(1)+' Hz':connection))
  if(yoloClient.latest?.supplement===false)latency.push('烟饮补充检测不可用')
 }
 html('latency',preparing?'模型加载中，尚未计入有效监测':m.stalled?'视频停帧':latency.join(' · ')||'暂无数据');html('runtime',duration(run&&m.stalled?(Date.now()-s.id)/100:totalTicks(s)))
 id('pause').hidden=!(run&&s.source==='演示回放')
 html('pause',s.preview?'▶　播放示例':paused?'▶　继续回放':'Ⅱ　暂停回放')
 const personalRisk=currentRiskState(s,run),siteRisk=anonymousLive?currentRiskState(anonymousLive,run):null
 const activeRisks=[...personalRisk.events,...(siteRisk?.events||[])].sort((a,b)=>Number(b.severity==='高风险')-Number(a.severity==='高风险')||Number(b.scope==='anonymous-live')-Number(a.scope==='anonymous-live'))
 const evt=activeRisks[0]||null,currentLevel=evt?eventLevel(evt):anonymousLive?'现场监测':personalRisk.level
 const frameRisks=[...new Set(activeRisks.map(e=>e.name))]
 const frameAlert=id('frameAlert')
 frameAlert.hidden=!frameRisks.length
 frameAlert.dataset.level=currentLevel==='高风险'?'danger':'warning'
 html('frameAlert',frameRisks.length?'<span class="alertIcon" aria-hidden="true">!</span><div><strong>'+esc(frameRisks.join(' · '))+'</strong><small>'+esc(currentLevel)+(activeRisks.every(isQualityAlert)?' · 请检查监测画面':' · 请注意驾驶安全')+'</small></div>':'')
 html('level',chip(run&&yoloClient&&currentLevel==='正常'&&!m.yoloObserved?'仅面部 · 正常':currentLevel,['预警','高风险'].includes(currentLevel)))
 if(evt)id('risk').dataset.alert=currentLevel==='高风险'?'danger':'warning'
 else delete id('risk').dataset.alert
 const lastConcern=run&&recentConcern&&Date.now()<recentConcern.until&&!evt?recentConcern:null
 const label=evt?(evt.scope==='anonymous-live'?'现场监测 · ':isQualityAlert(evt)?'监测质量 · ':'')+currentLevel+' · '+esc(evt.name):lastConcern?'最近观察 · '+esc(lastConcern.name):preparing?'正在加载检测模型':!run?'监控未启动或已结束':currentLevel==='未判定'?'当前未判定':anonymousLive?'现场监测 · 身份未确认':'当前无活动告警'
 html('risk','<div class="between"><b>'+label+'</b></div><p class="muted">'+(evt?clock(evidenceAt(evt))+'　'+esc(evt.reason||'当前检测到风险。')+(evt.scope==='anonymous-live'?'（现场风险提醒，不计入个人报告）':''):lastConcern?'正在等待新的可靠观测；不累计缺测风险和个人时长。':currentLevel==='未判定'?'当前有效观测不足，不能判断驾驶安全。':preparing?'已显示实时摄像头，检测就绪后开始记录。':!run?'启动监控后显示实时风险。':'风险恢复后此处自动清除，历史事件仍保存在事件记录。')+'</p>')
 html('tabs',['全部','预警记录','普通事件'].map((v,i)=>btn(v+' '+[s.events.length,a.alerts,s.events.length-a.alerts][i],'filter'+i,i===filter?'on':'')).join(''))
 refreshLiveEvents(s)
 const overview=new Set(),flags=flaggedMetrics(s,overview),urgent=m.level==='高风险'
 html('quick',metric({'疲劳等级':!m.valid||m.eyeBlocked?'—':m.fatigue>=.8?'困倦':m.fatigue>=.5||overview.has('疲劳等级')?'需关注':'低','视线方向':m.gaze||'—','行为识别':m.behavior||'—','EAR / MAR':m.valid?d.EAR+' / '+d.MAR:'—',...(m.issue?{'监测画面':m.issue}:{})},overview,urgent))
 const observed=observedTicks(s),total=totalTicks(s)
 const gazeUnknown=!m.valid||!m.gaze||['无法判定','未知','—'].includes(m.gaze)
 // 面部按异常指标计数，行为按当前生效的告警种类计数
 const actions=s.end?0:m.yoloAlerts?.length||0
 const faceFlags=flags.size-(flags.has('行为识别')?1:0)
 const alerts=[faceFlags?'面部指标'+faceFlags+'项':'',actions?'行为告警'+actions+'项':''].filter(Boolean).join(' · ')
 $('#detail summary').innerHTML='检测详情'+(alerts?'<span>'+(urgent?'高风险':'预警')+' · '+alerts+'</span>':'')
 html('metrics',metric({
  '眼睛开合比（EAR）':d.EAR||'—','嘴巴开合比（MAR）':d.MAR||'—','闭眼占比（PERCLOS）':d.PERCLOS||'—',
  '头姿':m.poseOnly?'侧脸仅头姿 · 偏航 '+m.yaw.toFixed(1)+'°':m.valid?'俯仰 '+m.pitch.toFixed(1)+'° / 偏航 '+m.yaw.toFixed(1)+'° / 侧倾 '+m.roll.toFixed(1)+'°':m.headDown?'疑似低头 · 补充定位':'—',
  '监测画面':m.stalled?'视频停帧':m.issue||(m.segmentation==='运行中'?'未见明显遮挡':'—'),
  '遮挡分割':m.segmentation==='运行中'&&visibility?.device?m.segmentation+' · '+visibility.device:m.segmentation||'—',
  ...(run&&yoloClient?{'人脸关键点':faceDevice(),'行为推理设备':yoloClient.latest?.deviceName||'等待结果'}:{}),
  '人脸':m.valid?(m.faceCount>1?'中央驾驶员 · 共'+m.faceCount+'人':'已跟踪'):m.located?'仅补充定位 · 无关键点':'未跟踪','有效观测':total?Math.round(100*observed/total)+'%':'—',
  '行为识别':m.behavior||'—',
  '安全带':s.source==='本机摄像头'&&!s.preview?(m.seatbelt?'已检出':'未确认'):'—',
  '连续闭眼':m.valid&&!m.eyeBlocked?(s.closed/10).toFixed(2)+' 秒':'—','眨眼 / 慢眨眼':(a.counts.眨眼||0)+' / '+(a.counts.慢眨眼||0),
  '哈欠':(a.counts.哈欠||0)+' 次','视线偏离':gazeUnknown?'—':['前方','正视','未触发偏离'].includes(m.gaze)?'否':'是',
  '低头 / 仰头':m.valid?((m.headDown??m.pitch>20)?'是 / 否':m.pitch< -20?'否 / 是':'否 / 否'):m.headDown?'是 / —':'—',
  '轨迹连续性':m.poseContinuityReason||'—',
  '原始头姿调试':m.poseDebug||'—',
  '视线判定依据':(anonymousLive?.last?.gazeGate||m.gazeGate)?(()=>{const g=anonymousLive?.last?.gazeGate||m.gazeGate;return g.basis+'；'+(g.elapsedMs/1000).toFixed(2)+' / 0.70 秒'})():'—',
  '转头判定门槛':(anonymousLive?.last?.turnGate||m.turnGate)?(()=>{const g=anonymousLive?.last?.turnGate||m.turnGate;return '原始 '+g.rawYaw.toFixed(1)+'° / 相对 '+g.relativeYaw.toFixed(1)+'°；≥'+g.threshold.toFixed(1)+'°；'+(g.elapsedMs/1000).toFixed(2)+' / 1.00 秒'+(Number.isFinite(g.baseThreshold)&&g.baseThreshold!==g.threshold?'（基准 '+g.baseThreshold.toFixed(1)+'°）':'')})():'—',
  '持续转头':m.poseOnly?(m.turning?'是（仅头姿）':'观察中'):!m.valid?'—':s.remote?(flags.has('持续转头')||m.sustainedTurn===true?'是':m.sustainedTurn===false?'否':'—'):(m.turning?'是':'否')
 },flags,urgent))
 html('sideMetrics',id('metrics').innerHTML)
 html('detailCount',alerts?faceFlags+actions+' 项异常':'')
 id('detailTrigger').title=alerts||'检测详情'
 id('detailCount').classList.toggle('urgent',urgent)
 html('sideStatus',title+' · '+clock(m.at||s.id)+' · '+esc(m.level||'未判定')+(alerts?' · '+alerts:''))

}
function modal(title,body){id('modalTitle').textContent=title;html('content',body);$('dialog').showModal()}
id('close').onclick=()=>$('dialog').close()

id('full').onclick=()=>id('stage').requestFullscreen().catch(()=>notice('当前窗口不支持全屏'))
id('marks').onchange=()=>{id('art').classList.toggle('clean',!id('marks').checked);ctx.clearRect(0,0,canvas.width,canvas.height)}
function evidence(t,e){
 const src=e.image
 return src&&/^data:image\/(jpeg|png);base64,/.test(src)?'<figure class="evidence" data-risk="'+riskStyle(e)+'"><img alt="'+esc(e.name)+'风险画面" src="'+esc(src)+'"><figcaption>'+esc(e.name)+' · '+date(evidenceAt(e))+' · '+(t.source==='演示回放'?'演示回放（模拟数据）':e.upgradedAt?'升级时画面':'触发时画面')+'</figcaption></figure>':'<p class="muted">'+esc(e.name)+' · 此事件未保存截图。</p>'
}
async function snapshot(mode,verifiedFrame){
 const c=document.createElement('canvas')
 // 保留原始画面比例，避免将4:3摄像头的面部证据拉宽
 c.width=mode===0?640:Math.min(640,video.videoWidth)
 c.height=Math.round(c.width*(mode===0?470/1100:video.videoHeight/video.videoWidth))
 const draw=c.getContext('2d')
 if(mode===0){
  const image=new Image()
  image.src='cabin.svg';await image.decode()
  draw.drawImage(image,0,0,c.width,c.height)
 }else{
  if(!verifiedFrame)throw Error('No verified sample'); draw.drawImage(verifiedFrame,0,0,c.width,c.height)
  draw.drawImage(canvas,0,0,c.width,c.height)
 }
 return c.toDataURL('image/jpeg',.65)
}
// 本地事件保留触发帧，行为事件保留发出推理请求时的JPEG
async function captureEvidence(events,mode,frame,at,verifiedFrame){
 const local=events.filter(e=>e.detector!=='YOLO'),yolo=events.filter(e=>e.detector==='YOLO')
 for(const group of [local,yolo]){
  if(!group.length)continue
  try{
   const image=group===local?await snapshot(mode,verifiedFrame):await yoloEvidence(frame)
   for(const e of group){e.image=image;e.imageAt=group===local?at:frame.at}
  }catch{notice('风险事件已记录，但本次画面截图失败。')}
 }
}
async function inspect(t,i){
 if(!await hydrate(t))return
 const e=t.events[i]
 inspectedTrip=t
 const previous=e.warningEvidence
 const prior=previous?'<details><summary>查看初次预警 · '+clock(previous.at)+'</summary>'+evidence(t,{...previous,name:e.name})+'<p>'+esc(previous.reason)+'</p>'+'</details>':''
 const timing='<p>'+esc(sourceLabel(t))+' · 起始 '+date(e.at)+'　持续 '+(e.len/10).toFixed(1)+' 秒</p>'
 modal(e.name,evidence(t,e)+prior+timing+'<p>'+esc(e.reason)+'</p><div class="metrics">'+metric(details(e.metrics))+'</div>'+btn('定位到时间轴','locate'+i))
}
function writeRecord(t){
 try{
  const tx=db.transaction('reports','readwrite')
  tx.objectStore('reports').put(t)
  tx.onabort=()=>notice('本机保存失败，请导出报告。')
 }catch{notice('本机保存失败，请导出报告。')}
}
function persist(t){
 if(!t.driverId||t.driverId!==driver?.id||t.imagesPending)return
 if(storageFailed)return notice('历史库不可用，请立即导出报告。')
 const record=t.end?t:{...t,checkpointAt:t.last.stalled?Date.now():t.last.at??t.id}
 if(db)writeRecord(record)
 else pendingSave.set(t.id,record)
}
function analysis(t){
 clearInterval(player);player=null
 review=t
 html('analysis','<div class="panel stack"><div class="between"><h2>'+esc(sourceLabel(t))+' · '+date(t.id)+'</h2><small>红色为高风险，橙色为预警，绿色为普通事件</small></div><div id="plot"></div><input type="range" aria-label="指标时间轴" min="0" value="0" id="seek"><div class="between"><button id="replay">▶　回放指标</button><b id="reading"></b></div></div><section class="panel"><h2>事件时间轴</h2><div id="timeline"></div></section>')
 id('seek').oninput=reading
 id('replay').onclick=()=>{
  if(player){clearInterval(player);player=null;html('replay','▶　回放指标');return}
  if(+id('seek').value>=interval(t))id('seek').value=0
  html('replay','Ⅱ　暂停');player=setInterval(()=>{const bar=id('seek');bar.value=+bar.value+100;reading();if(+bar.value>=interval(t))id('replay').click()},100)
 }
 updateAnalysis()
}
function reading(focus){
 const at=review.id+Number(id('seek').value)
 const event=focus?.metrics?focus:review.events.find(e=>evidenceAt(e)===at)
 const m=review.samples.findLast(x=>x.at<=at)
 const active=review.events.filter(e=>e.at<=at&&(e.lastAt??e.at+e.len*100)>=at)
 if(event&&!active.includes(event))active.push(event)
 const f=event?event.metrics.fatigue:m?.f,d=event?event.metrics.distraction:m?.d
 const valid=(event||m&&at-m.at<=1200)&&(Number.isFinite(f)||Number.isFinite(d))
 html('reading',clock(at)+'　'+(valid?'疲劳 '+fixed(f)+'　分心 '+fixed(d)+'　'+esc(active.map(x=>x.name).join('、')):'无有效采样'))
}
function seekTo(e){
 id('seek').value=evidenceAt(e)-review.id
 reading(e)
}
function updateAnalysis(){
 html('plot',chart(review,true));id('seek').max=interval(review);reading()
 html('timeline',review.events.map((e,i)=>row(e,i,'point')).reverse().join('')||'暂无事件')
}
// 首屏就能看到具体告警。相同类别按等级分别计数，点击回到该组首条记录
function reportAlerts(t){
 const groups=new Map()
 t.events.forEach((event,index)=>{
  if(!event.alert)return
  const level=eventLevel(event),key=level+event.name
  if(!groups.has(key))groups.set(key,{event,index,level,count:0})
  groups.get(key).count++
 })
 if(!groups.size)return ''
 const order=item=>item.level==='高风险'?0:1
 const links=[...groups.values()].sort((a,b)=>order(a)-order(b)).map(({event,index,level,count})=>{
  const name=esc(event.name)
  return '<button data-risk="'+riskStyle(event)+'" data-action="event'+index+'" title="查看首条'+name+'记录">'+
   '<span>'+esc(level)+'</span>'+name+' <b>'+count+'次</b> ›</button>'
 }).join('')
 return '<div class="alertOverview" role="group" aria-label="按等级查看告警">'+links+'</div>'
}
function reportCounts(t,counts){
 const alerts=new Map()
 for(const e of t.events){
  if(!e.alert||alerts.get(e.name)==='高风险')continue
  alerts.set(e.name,eventLevel(e))
 }
 const all={...Object.fromEntries(types.map(name=>[name,0])),...counts}
 return Object.entries(all).sort(([a],[b])=>Number(alerts.has(b))-Number(alerts.has(a))).map(([name,count])=>{
  const level=alerts.get(name)
  const kind=level==='高风险'?'danger':level?'warning':''
  return '<div data-risk="'+kind+'"><small>'+esc(name)+'</small><b>'+count+' 次</b>'+(level?'<span class="riskTag">'+level+'</span>':'')+'</div>'
 }).join('')
}
function summary(t){
 const a=stats(t)
 return [sourceLabel(t)+(t.interrupted?'（中断恢复）':'')+' · '+date(t.id)+(t.preview?'（演示预览）':t.end?' 至 '+date(t.end):'（进行中）'),'有效监测 '+duration(observedTicks(t))+'，预警 '+a.alerts+' 次，风险时长占比 '+a.ratio+'。',Object.entries(a.counts).map(([k,v])=>k+' '+v+' 次').join('，')||'暂无事件',a.advice].join('\n')
}
const driverReports=key=>archive.filter(t=>t.driverId!=null&&String(t.driverId)===String(key))
const reportProfile=t=>drivers.list().find(p=>String(p.id)===String(t.driverId))
async function report(t){
 if(!t)return
 selected=t;reportTripId=t.id
 if(t.imagesPending){
  html('report','<p class="muted">正在读取关键帧…</p>')
  if(!await hydrate(t)||selected!==t||page!=='reports')return
 }
 const a=stats(t)
 const name=t.driverName||reportProfile(t)?.name||'驾驶员'
 const exportOptions='<select id="reportFormat" aria-label="报告导出格式"><option value="print">打印 / PDF</option><option value="html">网页报告 HTML</option><option value="json">原始记录 JSON</option></select>'
 html('report','<div class="between"><h2>'+esc(name)+' · '+esc(sourceLabel(t))+' · '+date(t.id)+'</h2><div class="row">'+btn('事件回放','historyReplay')+btn('让助手分析','analyzeReport')+exportOptions+btn('导出报告','export','primary')+'</div></div><div class="metrics">'+metric({'有效监测':duration(observedTicks(t)),'预警次数':a.alerts,'监测质量告警':t.events.filter(isQualityAlert).length,'风险时长占比':a.ratio,'总时长':duration(totalTicks(t)),'未判定时长':duration(Math.max(0,totalTicks(t)-observedTicks(t))),'行为检测可用':t.timing&&t.source==='本机摄像头'?duration(t.yoloValid):'—'},new Set(a.alerts?['预警次数']:[]),t.events.some(e=>riskStyle(e)==='danger'))+'</div>'+reportAlerts(t)+'<div id="historyPlot">'+chart(t)+'</div><h3>分类次数</h3><div class="metrics">'+reportCounts(t,a.counts)+'</div><h3>驾驶建议</h3><p class="answer">'+a.advice+'</p><small>'+(t.interrupted?'本次监控中断，已恢复至最近一次保存。':'')+(t.timing?'风险占比为有效监测期间处于预警或高风险的时长占比。':'历史记录沿用原有采样统计。')+'行为检测可用时长独立统计；监测质量告警属于设备或画面状态，不计为身份未确认期间的个人驾驶行为。报告和导出文件可能包含关键帧，仅供功能验证。</small>')
 id('report').insertAdjacentHTML('beforeend','<h3>风险画面记录</h3><div class="evidenceList">'+t.events.map((e,i)=>e.alert?'<button data-risk="'+riskStyle(e)+'" data-action="event'+i+'"><span class="riskTag">'+esc(eventLevel(e))+'</span>'+evidence(t,e)+'</button>':'').join('')+'</div>')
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
 html('list',items.map(t=>btn(esc(sourceLabel(t))+(t.interrupted?'（中断恢复）':'')+' · '+date(t.id)+'<small>'+duration(observedTicks(t))+' 有效监测</small>'+(t.events.some(e=>e.alert)?'<span class="riskTag" data-risk="'+(t.events.some(e=>riskStyle(e)==='danger')?'danger':'warning')+'">告警 '+t.events.filter(e=>e.alert).length+' 次</span>':''),'report'+t.id)).join(''))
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
 agentDriverId=driverId;agentTripId=tripId??null;agentFocus=null;chat=[]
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
 const trips=agentTrips(),key=agentDriverId??driver?.id
 if(agentTripId!==null&&!trips.some(t=>t.id===agentTripId))agentTripId=null
 const t=trips.find(item=>item.id===agentTripId)
 if(key==null){
  html('agent','<section class="panel stack driverEmpty"><h2>暂无可分析的驾驶记录</h2><p>请选择驾驶员，完成一次监控后即可查看个人历史。</p><div class="row"><a href="#reports">查看驾驶报告</a>'+btn('选择驾驶员','pick','primary')+'</div>'+connectionMarkup+'</section>')
  bindConnection(id('agentConnection'),cloudPreferences,{driverId:agentDriverId,tripId:agentTripId});return
 }
 const name=drivers.list().find(p=>String(p.id)===String(key))?.name||t?.driverName||driver?.name||'驾驶员'
 const allHistory=!t,realCount=realHistory(trips,key).length,questions=allHistory?personalQuestions:quickQuestions
 html('agent','<section class="panel stack"><div class="between"><h2>驾驶安全助手 · '+esc(name)+'</h2><span class="chip" id="agentMode">本地Qwen（离线）</span></div><div class="row"><label>分析范围 <select id="context"><option value="all">个人全部真实历史（'+realCount+' 趟）</option>'+trips.map(item=>'<option value="'+item.id+'">'+esc(sourceLabel(item))+' · '+date(item.id)+(item.end?'':'（监控中）')+'</option>').join('')+'</select></label>'+(agentDriverId!=null&&driver?btn('切回当前驾驶员','agentCurrent'):'')+'</div>'+connectionMarkup+'<div class="row quickQuestions" aria-label="快捷问题">'+questions.map(q=>btn(esc(q.label),'ask'+esc(q.question)).replace('<button','<button title="'+esc(q.question)+'" aria-label="'+esc(q.question)+'"')).join('')+'</div><div id="chat" class="chat stack" aria-live="polite"></div><form><input required maxlength="500" aria-label="提问" placeholder="'+(allHistory?'询问个人驾驶历史、风险时段、习惯或同组对比':'询问本次事件、指标或历史变化')+'"><button class="primary">发送</button></form></section>')
 const picker=id('context')
 picker.value=t?String(t.id):'all'
 picker.onchange=()=>{agentTripId=picker.value==='all'?null:Number(picker.value);agentFocus=null;chat=[];assistant()}
 $('#agent form').onsubmit=e=>{e.preventDefault();const input=$('#agent form input');ask(input.value);input.value=''}
 const badge=id('agentMode')
 fetch('/api/dms/assistant/status',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(status=>{
  if(!badge.isConnected)return
  agentModelReady=status?.ready===true
 }).catch(()=>{if(badge.isConnected)agentModelReady=false})
 bindConnection(id('agentConnection'),cloudPreferences,{driverId:agentDriverId,tripId:agentTripId})
 showChat()
}
function showChat(){
 const panel=id('chat')
 if(!panel)return
 html('chat',chat.map(({question,text,evidence,label,tripRefs=[]},i)=>'<div class="answer question">'+esc(question)+'</div><div class="answer"><small>'+esc(label)+'</small>\n'+esc(text)+
  (evidence.length?'<div class="row">'+evidence.map(({trip,index},j)=>{
   const event=trip.events[index]
   return btn('查看 '+(tripRefs.length||agentTripId===null?date(trip.id)+' ':'')+relativeTime(trip,event)+' '+esc(event.name)+' · '+eventLevel(event),'agentEvidence'+i+'-'+j,'text-button')
  }).join('')+'</div>':'')+(tripRefs.length?'<div class="row">'+tripRefs.map((trip,j)=>btn('查看行程 '+date(trip.id),'agentTrip'+i+'-'+j,'text-button')).join('')+'</div>':'')+'</div>').join(''))
 panel.scrollTop=panel.scrollHeight
}
const modelQuestions={
 highest:'这趟最值得回看哪次？',recent:'最近一次预警是什么？',longest:'持续最长的告警是哪次？',
 compare:'和上次对比',summary:'总结本次行程',metrics:'最后一帧的指标',duration:'本次有效监测多久'
}
const cloudErrors={
 compatible_url:'请使用HTTPS地址或本机HTTP地址，地址中不能带账号、密钥或查询参数',
 compatible_model:'请填写模型名',
 compatible_key:'请检查API密钥，外部服务需要密钥',
 compatible_inconsistent:'自定义模型的告警总数与报告不符',
 qwen_multiple:'两项行为分开列出，便于逐条核对',
 compatible_response:'兼容接口未返回可用的聊天内容，请核对地址和模型名',
 qwen_unavailable:'找不到离线模型或运行程序',
 qwen_inconsistent:'Qwen解读未通过报告核对',
 qwen_incomplete:'该类别缺少可核对的告警详情',
 qwen_no_history:'缺少上次同来源记录',
 qwen_failed:'本地模型未能完成推理',
 qwen_busy:'本地Qwen仍在解读上一条问题',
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
async function cloudAnswer(entry,trip,previous,question,focus,provider,facts){
 const local=provider==='qwen',custom=provider==='compatible'
 const body={question:local||custom?question:onlineTripPrompt(question,{hasLocalAnswer:!facts.needsIntent}),provider,report:cloudReport(trip,focus),previous:cloudReport(previous,null,local)}
 if(provider==='chatgpt')body.model=$('#chatGPTModels select')?.value
 if(custom)body.settings=cloudPreferences.settings
 const response=await fetch(local||custom?'/api/dms/assistant/answer':'/api/dms/assistant/openai/answer',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify(body),signal:AbortSignal.timeout(({chatgpt:85000,compatible:50000,qwen:65000})[provider]||24500)
 })
 const result=await response.json()
 if(!response.ok)throw Error(cloudErrors[result.error]||'未返回可用回答')
 if(typeof result.answer!=='string'||!Array.isArray(result.evidence))throw Error('回答格式异常')
 if(!chat.includes(entry))return
 entry.text=mergeAnalysis(facts.needsIntent?'':facts.text,result.answer)
 const evidence=result.evidence.filter(i=>Number.isInteger(i)&&trip.events[i]).map(index=>({trip,index}))
 entry.evidence=(facts.quick||local||custom&&!evidence.length)&&facts.evidence.length?facts.evidence:evidence
 entry.label+=' · '+({qwen:'离线Qwen',compatible:'自定义API',chatgpt:'ChatGPT',api:'OpenAI'})[provider]+' · '+result.model
 if(local&&result.deviceName)entry.label+=' · '+(result.device==='cpu'?'CPU':'GPU · '+result.deviceName)
 if(entry.evidence.length===1&&chat.at(-1)===entry)agentFocus=entry.evidence[0]
}
function selectedProvider(){
 const value=id('assistantProvider')?.value
 return value==='api'&&id('onlineConnection')?.value==='chatgpt'?'chatgpt':value
}
async function askPersonal(question){
 const key=agentDriverId??driver?.id
 if(key==null)return
 const facts=answerPersonal(archive,key,question)
 const entry={question,...facts,label:'个人历史 · 真实本机摄像头行程'}
 chat.push(entry);showChat()
 if(!facts.modelPrompt||!['qwen','api','chatgpt'].includes(selectedProvider()))return
 const provider=selectedProvider()
 const body={provider,question:provider==='qwen'?(facts.localPrompt||facts.modelPrompt):facts.modelPrompt,report:facts.modelReport,previous:null}
 if(provider==='chatgpt')body.model=$('#chatGPTModels select')?.value
 try{
  const response=await fetch(provider==='qwen'?'/api/dms/assistant/answer':'/api/dms/assistant/openai/answer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(provider==='qwen'?65000:85000)})
  const data=await response.json()
  if(!response.ok||typeof data.answer!=='string')throw Error(cloudErrors[data.error]||'模型解读不可用')
  if(!chat.includes(entry))return
  entry.text=mergeAnalysis(facts.text,data.answer,{beforeDetails:true})
  entry.label+=' · '+(provider==='qwen'?'离线Qwen':provider==='chatgpt'?'ChatGPT':'OpenAI')+' · '+String(data.model||'')
 }catch(error){
  if(!chat.includes(entry))return
  entry.text=facts.text+'\n\n'+(error.message||'在线解读暂不可用')+'。'
 }
 showChat()
}
async function ask(raw){
 const question=raw.trim()
 if(!question||!id('chat'))return
 if(agentTripId===null){
  if(/^(?:帮我|请)?(?:关闭|启动|取消|停止|控制|确认(?:告警|预警|.*关注)|删除)/.test(question)){chat.push({question,text:'这里只提供个人驾驶记录查询，不执行告警、设备或档案操作。',evidence:[],label:'本地个人历史'});showChat();return}
  return askPersonal(question)
 }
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
 const provider=selectedProvider()
 const focus=agentFocus
 let answer=answerTrip(trip,question,{previous,focus,history:trips})
 if((provider==='qwen'||provider==='compatible')&&answer.needsIntent)answer=answerTrip(trip,'总结本次行程')
 if(answer.evidence.length===1)agentFocus=answer.evidence[0]
 const entry={question,...answer,label:sourceLabel(trip)+' · '+date(trip.id)}
 chat.push(entry)
 showChat()
 if(/^(?:帮我|请)?(?:关闭|启动|取消|停止|控制|确认(?:告警|预警|.*关注)|删除)/.test(question))return
 if(['chatgpt','api','compatible','qwen'].includes(provider)){
  const waiting={qwen:'本地Qwen正在解读报告…',compatible:'正在请求自定义接口…'}
  entry.text=waiting[provider]||'正在请求OpenAI云端回答…';showChat()
  try{
   await cloudAnswer(entry,trip,previous,question,focus,provider,answer)
   if(chat.includes(entry))showChat()
   return
  }catch(error){
   if(!chat.includes(entry))return
   entry.text=answer.text
   entry.label+=' · 已显示本地统计'
   const reason=error.name==='TimeoutError'?'请求超时':(error.message||'请检查连接')
   entry.text=reason+'。以下为本地统计。\n'+entry.text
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
 if(k.startsWith('point')){if(player)id('replay').click();seekTo(review.events[i]);inspect(review,i)}

 if(k.startsWith('ask'))ask(k.slice(3))
 if(k==='analyzeReport'&&selected){agentEntryExplicit=true;resetAgent(selected.driverId,selected.id);location.hash='agent'}
 if(k==='agentCurrent'){resetAgent(null,null);assistant()}
 if(k.startsWith('agentTrip')){
  const [,message,idx]=/^agentTrip(\d+)-(\d+)$/.exec(k)||[]
  const trip=chat[message]?.tripRefs?.[idx]
  if(trip){window.history.pushState(null,'','#analysis');route();analysis(trip)}
 }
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
  if(Number.isFinite(i)){seekTo(t.events[i])}
  scrollTo(0,0)
 }
}

id('docs').onclick=()=>modal('监控来源与数据说明','<p>默认使用本机摄像头。请让驾驶员保持在画面中央，点击启动监控后自动验证已选驾驶员，稳定匹配即锁定并开始监控。多人同框仍追踪唯一匹配的已锁定驾驶员；身份冲突、遮挡或失配时暂停个人预警。行为仅在明确区域关联时归属，不自动切换其他人。演示回放使用模拟数据，不访问摄像头。</p><p>仅将采样图传给本机YOLO服务。手机使用、吸烟等按连续的检测结果计时，安全带仅显示正向检出。响应超过950毫秒的结果不参与预警。人脸监测与行为检测分别显示可用情况。</p><p>本机按实际新帧间隔计时，间隔超过750毫秒会中断累计。PERCLOS为最近最多600个有效样本中闭眼样本的比例，个人闭眼阈值取睁眼与闭眼参考值的中点，默认0.20。行程、指标和告警关键帧保存在本机浏览器，导出文件也可能包含人脸。未保存完整视频。仅供测试。</p>')
// Preload static assets after first paint; don't instantiate or run a detector before a user starts.
const preloadStaticFace=()=>warmFaceAssets().catch(()=>{})
if(window.requestIdleCallback)requestIdleCallback(preloadStaticFace,{timeout:1500});else setTimeout(preloadStaticFace,250)
let warmingFace=null
function prepareMonitoring(){
 const segment=createVisibility();preloadStaticFace()
 let timer,closed=false,startCalled=false
 const segReady=Promise.race([segment.prepared,new Promise(resolve=>{timer=setTimeout(resolve,5000)})])
 const warm={segment,done:false,error:null,ready:null,close(){if(closed)return;closed=true;clearTimeout(timer);segment.close()},
  startFace(){if(startCalled||closed)return;startCalled=true
   warmingFace??=Promise.resolve().then(()=>loadFace(false)).then(()=>{loadPoseFallback()}).finally(()=>{warmingFace=null})
   warm.ready=Promise.all([warmingFace,segReady]).then(()=>{warm.done=true},error=>{warm.error=error;warm.done=true}).finally(()=>clearTimeout(timer))
  }}
 return warm
}
let startupPrevious=null,startupWarm=null,anonymousLive=null,activeAnonymous=null,recentConcern=null
function release(){activeAnonymous?.reset();activeAnonymous=null;anonymousLive=null;recentConcern=null
 if(startupWarm){startupWarm.close();startupWarm=null;visibility=null}
 silence();clearTimeout(timer);serial++;identityAbort?.abort();identityAbort=null
 framesSeen?.close();framesSeen=null
 visibility?.close();visibility=null
 stream?.getTracks().forEach(track=>track.stop());stream=null;video.srcObject=null;video.hidden=canvas.hidden=true
 yoloClient?.close();yoloClient=null
 delete document.body.dataset.monitoring
}
function finish(interrupted=false,end=Date.now()){
 const t=s
 t.end=t.source==='演示回放'?t.last.at??t.id:end
 if(interrupted)t.interrupted=true
 t.preview=false
 archive.unshift(t);historyList.unshift(t);persist(t)
 reportDriverId=String(t.driverId);reportDate='';reportTripId=t.id;selected=t
}
async function stop(interrupted=false){
 if(!run||stopping)return
 const end=Date.now(),trip=s
 silence();release()
 // 停止时间取点击时刻。最后一次预警或升级的异步截图写入后，报告才可读取
 if(savingEvidence){
  stopping=true;id('start').disabled=true;html('start','正在保存…')
  await savingEvidence
  stopping=false;id('start').disabled=false
  if(!run||s!==trip)return
 }
 run=false;paused=false;source.disabled=false
 finish(interrupted,end)
 location.hash='reports';if(page==='reports')reports()
 render()
}
async function begin(lockedId=null,approvedStream=null,warm=null){
 if(!driver||run||source.disabled||source.value!=='本机摄像头'||lockedId!==driver.id||!template(driver)||!approvedStream?.getVideoTracks().some(t=>t.readyState==='live')){
  warm?.close();approvedStream?.getTracks().forEach(t=>t.stop());return notice('当前驾驶员尚未通过自动身份验证')
 }
 if(agentDriverId===null)resetAgent(null,null)
 notice('');const mode=1,token=++serial
 source.disabled=true;id('start').disabled=false
 stream=approvedStream;startupPrevious=s
 if(alertSound.enabled)alertSound.resume().catch(()=>notice('提示音不可用。'))
 const t=session(source.value,true)
 t.driverId=driver.id;t.driverName=driver.name;t.driverCode=driver.code
 t.personalized=mode===1&&!!driver.ref
 const behaviorTracker=mode===1?createBehaviorTracker():null
 const identityStable=stableIdentity(),poseTrack=poseContinuity({graceMs:Infinity}),identityQuality=identityObservationState(),anon=anonymousMonitor();activeAnonymous=anon;let identityEpoch=0,identityWasValid=false,behaviorWasEligible=false,poseLimited=false,poseMirror=false,lastPoseObservedAt=-Infinity
 const identityController=new AbortController();identityAbort=identityController
 try{
  if(mode===1){
   const cameraStream=approvedStream
   if(token!==serial){cameraStream.getTracks().forEach(track=>track.stop());return}
   stream=cameraStream;video.srcObject=stream;video.hidden=false;canvas.hidden=true;id('art').hidden=true
   startupWarm=warm??prepareMonitoring();visibility=startupWarm.segment
   s=t;render()
   await video.play()
   if(token!==serial)return
   // Paint the raw video first. GPU/WASM detector creation must not block the green identity modal.
   await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)))
   if(token!==serial)return
   startupWarm.startFace()
   // While the original success stream is visible and the models still load,
   // keep verifying it without running any face/YOLO behavior scoring or saving samples.
   const startedReady=startupWarm.done
   if(!startedReady){
    const startupFrames=videoFrames(video)
    let lastVerified=Date.now()
    try{
     while(token===serial&&!startupWarm.done){
      if(!startupFrames.next()){if(startupWarm.done)break;if(Date.now()-lastVerified>1000&&video.readyState<2)throw Error('启动期间摄像头画面不可用');await new Promise(r=>setTimeout(r,60));continue}
      const capturedAt=Date.now();let obs;try{obs=await inspectFrame(captureFrame(video),identityController.signal)}catch{if(token!==serial)return;await new Promise(r=>setTimeout(r,100));continue}
      if(token!==serial)return
      if(Date.now()-capturedAt>1000)continue
      if(verificationStatus(obs,drivers.identityProfiles()).id!==lockedId)throw Error('启动期间驾驶员身份未通过，请重新启动验证')
      lastVerified=capturedAt
      if(!startupWarm.done)await new Promise(r=>setTimeout(r,230))
     }
    }finally{startupFrames.close()}
   }
   if(token!==serial)return
   await startupWarm.ready
   if(token!==serial)return
   if(startupWarm.error)throw startupWarm.error
   // A final fresh identity check closes the handoff window before recording begins.
   const at=Date.now(),obs=await inspectFrame(captureFrame(video),identityController.signal)
   if(token!==serial)return
   if(Date.now()-at>1000||verificationStatus(obs,drivers.identityProfiles()).id!==lockedId)throw Error('启动期间驾驶员身份未通过，请重新启动验证')
   // Transfer initialized visibility worker into the monitoring lifecycle.
   startupWarm=null
   // 首次检测到脸时才会构建关键点计算图，预热帧不计入行程、帧率和事件
   if(faceDevice()==='GPU')camera(video,ctx,false,false)
   framesSeen=videoFrames(video);yoloClient=createYoloClient()
  }else if(mode===0){
   const art=await fetch('./cabin.svg')
   if(!art.ok)throw Error('无法加载演示图')
   id('art').innerHTML=await art.text()
  }else throw Error('不支持该监控来源')
  if(token!==serial)return
  s=t;t.id=Date.now();t.preview=false;startupPrevious=null;document.body.dataset.monitoring='true'
  let lastArrival=t.id,lastSave=0,lastLoss=0,lastConflict=0,lastStallUpdate=0,lastRender=0,identityPending=null,identityLatest=null,identityConflict=false
  run=true;paused=false;filter=0
  id('art').hidden=mode!==0;video.hidden=mode!==1;canvas.hidden=mode!==1
  if(page!=='live')location.hash='live'
  render()
  // 停帧和长间隔均中止上一段推理，避免旧响应在恢复后进入新事件
  function interruptVideo(){
   alertSound.reconcile([]);anon.reset();anonymousLive=null;identityEpoch++;identityStable.reset();poseTrack.reset();identityQuality.reset();poseLimited=false;identityWasValid=false;behaviorWasEligible=false;behaviorTracker.reset();yoloClient.close();yoloClient=createYoloClient();visibility.reset()
   ctx.clearRect(0,0,canvas.width,canvas.height)
  }
  async function tick(){
   if(serial!==token)return
   const before=performance.now()
   let wait=mode===0?100:1000/30
   try{
    if(paused)return
    const now=mode===0?t.id+t.n*100:Date.now()
    if(mode===1){
     if(stream.getVideoTracks()[0].readyState==='ended')throw Error('摄像头已断开')
     if(!framesSeen.next()){
       wait=t.last.stalled?80:8
      if(now-lastArrival>maxFrameGap&&!t.last.stalled){
       interruptVideo()
       measure(t,{...blank(),stalled:true,behavior:'视频停帧'},now)
       persist(t);render();lastStallUpdate=now
      }else if(t.last.stalled&&now-lastStallUpdate>=500){
       // 总时长随时钟更新，停帧期间不生成重复样本
       render();lastStallUpdate=now
       if(now-lastSave>=5000){persist(t);lastSave=now}
      }
      return
     }
     // A fresh frame after slow inference is not a camera stall; actual missing-frame intervals above remain bounded.
     lastArrival=now
    }
    const marks=id('marks').checked
    let frame,obs,m,sent
    if(mode===0)m=demo(t.n)
    else {
     frame=captureFrame(video)
     if(now-lastPoseObservedAt>1000)poseMirror=false;frame.dmsMirrorPose=poseMirror
     // CPU identity request and the original central MediaPipe result use the same immutable
     // snapshot; the preferred identity region reuses the exact same MP result, not a second model pass.
     // Identity must never create a queue of stale requests. For clear extreme pose or missing
     // landmarks, pose/quality can proceed while this one request runs. Cached identity only
     // vetoes anonymous observations; personal metrics still require the exact same snapshot.
     let ownJob=null
     if(!identityPending){
      const job={at:now,started:performance.now(),view:null,done:false,result:null};ownJob=identityPending=job
      let submitted;job.submitted=new Promise(resolve=>submitted=resolve);job.promise=inspectFrame(frame,identityController.signal,submitted).catch(()=>null).then(result=>{submitted()
       job.done=true;job.result=result;job.ms=performance.now()-job.started;job.received=Date.now()
       if(identityPending===job)identityPending=null
       if(serial!==token||identityController.signal.aborted)return result
       if(result&&Date.now()-job.at<=1800){
        const vs=verificationStatus(result,drivers.identityProfiles())
        job.veto=!faceMatch(result,drivers.identityProfiles(),lockedId)&&(vs.kind==='ambiguous'||vs.kind==='multiple'||vs.kind==='match'&&vs.id!==lockedId||identityWarningEligible(vs,lockedId,result,job.view))
        identityLatest=job
        if(job.veto){identityConflict=true;anon.reset();anonymousLive=null;alertSound.reconcile(currentRiskState(t,true).events.filter(isQualityAlert),{wrongPerson:true})}
       }
       return result
      })
     }
     if(ownJob)await Promise.race([ownJob.submitted,new Promise(resolve=>setTimeout(resolve,80))]);if(serial!==token||identityController.signal.aborted)return
     const mainStart=performance.now(),centralView=camera(frame,ctx,false,false,visibility,null),mainMs=performance.now()-mainStart
     if(ownJob)ownJob.view=centralView
     const extreme=centralView?.valid&&(Math.abs(centralView.yaw)>=38||Math.abs(centralView.pitch)>=30)
     const deferred=(!centralView?.valid||extreme)&&!ownJob?.done&&(!ownJob||(identityLatest?.ms??0)>=180)
     if(!deferred&&ownJob&&!ownJob.done)await ownJob.promise
     if(serial!==token||identityController.signal.aborted)return
     const sameFrame=!!ownJob?.done,latest=identityLatest,identityFresh=!!latest&&now-latest.received<=1500&&now-latest.at<=2700
     obs=sameFrame?ownJob.result:identityFresh||latest?.veto?latest?.result:null
     const timely=sameFrame?Date.now()-now<=maxFrameGap:identityFresh
     const match=sameFrame&&timely?faceMatch(obs,drivers.identityProfiles(),lockedId):null; m=match?camera(frame,ctx,marks,false,visibility,match.box):blank()
     const verified=sameFrame&&timely&&verifiedFrame(obs,m,drivers.identityProfiles(),lockedId)
     const stable=identityStable.update(verified?lockedId:null,now)===lockedId;if(verified&&stable)identityConflict=false
     const bridgeBox=sameFrame&&timely&&(!verified||!stable)?poseTrack.candidate(obs,drivers.identityProfiles(),lockedId,now):null
     const status=verificationStatus(obs,drivers.identityProfiles())
     // Run the original central-face pose path even when biometric tracking cannot establish an anchor.
     let rawView=(!verified||!stable)?(match&&m.valid?m:centralView):m
     if((!verified||!stable)&&rawView?.faceCount===0&&(!rawView.issue||['人脸不在摄像头范围内','人脸被遮挡'].includes(rawView.issue))&&(!obs||obs.count<=1)&&status.kind!=='ambiguous'&&!(status.kind==='match'&&status.id!==lockedId)){const roi=cameraPoseFallback(frame,visibility);if(roi)rawView=roi}
     if(status.kind==="ambiguous"||status.kind==="multiple"||status.kind==="match"&&status.id!==lockedId||rawView?.faceCount>1||rawView?.faceBlocked||rawView?.issue==="摄像头被部分遮挡"){poseMirror=false;lastPoseObservedAt=-Infinity}
     else if(rawView?.valid&&rawView.faceCount===1&&Number.isFinite(rawView.yaw)){poseMirror=nextPoseMirror(poseMirror,rawView.yaw);lastPoseObservedAt=now}
     const anchored=!rawView?.roiPose&&!!bridgeBox&&poseTrack.accept(rawView,now)
     const sceneFallback=(!verified||!stable)&&identityFresh&&!identityConflict&&!latest?.veto&&scenePoseEligible(rawView,obs,status,lockedId)
     const poseDebug="主模型 "+Math.round(mainMs)+"ms / 身份 "+(latest?.ms!=null?Math.round(latest.ms)+"ms":"等待")+(sameFrame?"（同帧）":"（异步，仅现场）")+"; 身份采集年龄 "+(latest?now-latest.at:"—")+"ms, 响应年龄 "+(latest?now-latest.received:"—")+"ms, 冲突 "+identityConflict+"; MP: "+(rawView?.faceCount??0)+"; SFace: "+(obs?.count??"—")+"; yaw/pitch/roll: "+[rawView?.yaw??rawView?.observedPose?.yaw,rawView?.pitch??rawView?.observedPose?.pitch,rawView?.roll??rawView?.observedPose?.roll].map(x=>Number.isFinite(x)?Math.round(x):"—").join("/")+"; "+status.kind+(rawView?.mirroredPose?" / 镜像逆变换":"")+(!rawView?.valid&&rawView?.observedPose?" / 姿态被质量拒绝":"")+(rawView?.roiPose?" / 中央ROI "+Math.round(rawView.poseInferenceMs)+"ms":"")
     if(anchored||sceneFallback){
      const tracked=rawView
      {
       identityQuality.reset();recentConcern=null;poseLimited=true
       if(identityWasValid){identityEpoch++;behaviorTracker.reset();yoloClient.close();yoloClient=createYoloClient()}
       identityWasValid=false;behaviorWasEligible=false
       // A continuous matched track may retain existing scene safety; fallback uses measured pose only.
       // A known different driver or ambiguous multiple faces is excluded.
       const onSite=anon.observe(frame,tracked,obs,now,status,{poseFallback:!anchored})
       if(onSite?.trip){
        anonymousLive=onSite.trip;anonymousLive.poseFallback=!anchored
        const limited={valid:false,identityPaused:true,observationAvailable:true,behavior:anchored?'身份未确认 · 同一轨迹现场监测':'身份未确认 · 现场头姿监测',poseContinuityReason:anchored?poseTrack.reason:'原版中央脸头姿 · 仅现场',poseDebug:poseDebug+'; '+Object.entries(anonymousLive.since).map(([k,v])=>k+': '+Math.max(0,Math.round(now-(v.at??v)))+'ms').join(' / ')}
        measure(t,limited,now)
        alertSound.reconcile([...currentRiskState(t,true).events,...currentRiskState(anonymousLive,true).events])
        if(onSite.events.length)alertSound.notify(onSite.events,{identityConfirmed:false,anonymousConfirmed:true})
        if(now-lastSave>=5000){persist(t);lastSave=now}
        framesSeen.complete(Date.now());if(onSite.events.length||now-lastRender>=220){render();lastRender=now}
        return
       }
       // A missing/covered landmark or invalid track cannot continue anonymous safety.
       anon.reset();anonymousLive=null;poseTrack.reset()
      }
     }
     if(!verified||!stable){
      const priorConcern=(anonymousLive?currentRiskState(anonymousLive,true):currentRiskState(t,true)).event
      const continuationReason=poseTrack.reason
      if(identityWasValid)interruptVideo()
      poseTrack.reset();identityWasValid=false;behaviorWasEligible=false
      ctx.clearRect(0,0,canvas.width,canvas.height)
      // Always inspect raw camera quality. No matched driver => never run/attribute personal metrics.
      const quality=rawView?.faceCount>0||rawView?.issue?rawView:(match?m:visibility.inspect(frame,null,Number.isInteger(obs?.count)?obs.count:0,performance.now()))
      const unavailable=pausedQuality(quality,obs,!!match,timely);unavailable.poseContinuityReason=timely?continuationReason:'画面或身份响应过期';unavailable.poseDebug=poseDebug
      const status=verificationStatus(obs,drivers.identityProfiles())
      let unresolved=null,anonymousView=null
      // A missed SFace match is not proof that nobody is visible. Coarse presence only;
      // do not retain pose, eye or mouth measurements from an unverified face.
      if(timely&&(!obs||obs.count===0)&&(!unavailable.issue||unavailable.issue==='人脸不在摄像头范围内')){
       const presence=rawView;anonymousView=presence
       if(hasCentralPresence(presence)){unavailable.issue=null;unresolved='驾驶员身份观察受限'}
      }
      if(!unavailable.issue&&timely&&obs?.count>0&&!verified){
       if(obs.count===1&&!match&&(status.kind==='unknown'||status.kind==='match'&&status.id!==lockedId)){
        const observed=obs.faces?.[0]?.box
        const view=observed?rawView:null;anonymousView=view
        unresolved=identityWarningEligible(status,lockedId,obs,view)?'驾驶员身份未确认':'驾驶员身份观察受限'
       }else unresolved='驾驶员身份观察受限'
      }
      // A known different driver remains an identity issue. Otherwise, when a central face is
      // actually present but no valid pose is available, use the requested 2s pose-limited reminder.
      // This is session quality only, not a claim that the driver left the seat.
      if(!unavailable.issue&&status.kind==='match'&&status.id!==lockedId)unresolved='驾驶员身份未确认'
      if((!unavailable.issue||['人脸不在摄像头范围内','人脸关键点不可用'].includes(unavailable.issue))&&unresolved!=='驾驶员身份未确认'&&poseObservationFallback({...rawView,presenceHint:rawView?.presenceHint||quality?.presenceHint},obs,status,lockedId,identityConflict)){
       unavailable.issue='侧脸观察受限';unavailable.poseUnobservable=true;unresolved=null
      }
      // Existing session reminder stays until strong three-frame reacquisition, not merely one frame.
      if(!unavailable.issue&&verified&&!stable&&['驾驶员身份未确认','驾驶员身份观察受限'].includes(t.visibility?.event?.name))unresolved=t.visibility.event.name
      // Brief genuine observation gaps never add risk samples. Retain only a labeled last-observed
      // concern as a visual cue for up to 2s, never switch identities or continue an active claim.
      const uncertainGap=['人脸不在摄像头范围内','侧脸观察受限'].includes(unavailable.issue)||(!unavailable.issue&&unresolved==='驾驶员身份观察受限'&&status.kind!=='multiple'&&status.kind!=='ambiguous'&&!(status.kind==='match'&&status.id!==lockedId))
      const poseHold=uncertainGap&&timely&&(!obs||obs.count<=1)&&(rawView?.faceCount??0)<=1&&status.kind!=='multiple'&&status.kind!=='ambiguous'&&!(status.kind==='match'&&status.id!==lockedId)&&!unavailable.faceBlocked
      unavailable.poseHold=poseHold;if(!poseHold||!anon.suspend(now))anon.reset();anonymousLive=null
      if(uncertainGap&&priorConcern&&!isQualityAlert(priorConcern))recentConcern={name:priorConcern.name,until:now+2000}
      else if(!uncertainGap)recentConcern=null
      const observation=identityQuality.update(unavailable.issue?null:unresolved,now)
      if(observation.issue){unavailable.issue=observation.issue;unavailable.identityQualityReady=observation.ready}
      // Final UI observation state drives the deadline, not a fluctuating intermediate label.
      unavailable.observationAvailable=false
      const rawQuality=quality?.issue
      unavailable.observationCause=(["摄像头被完全遮挡","摄像头被部分遮挡"].includes(rawQuality)?rawQuality:status.kind==='match'&&status.id!==lockedId?'驾驶员身份未确认':unavailable.issue==='驾驶员身份未确认'?'驾驶员身份未确认':rawQuality==='人脸被遮挡'&&quality?.faceBlocked?'人脸被遮挡':unavailable.issue==='人脸不在摄像头范围内'&&!hasCentralPresence(rawView)&&!quality?.presenceHint&&obs?.count===0?'人脸不在摄像头范围内':unavailable.issue==='侧脸观察受限'||!identityConflict&&status.kind!=='multiple'&&status.kind!=='ambiguous'&&(hasCentralPresence(rawView)||quality?.presenceHint||obs?.count===1)?'侧脸观察受限':unavailable.issue||'驾驶员身份观察受限')
      poseTrack.reset()
      const beforeQuality=t.events.length,qualityUpgrades=measure(t,unavailable,now)
      const qualityAlerts=[...t.events.slice(beforeQuality),...qualityUpgrades].filter(isQualityAlert)
      alertSound.reconcile(currentRiskState(t,true).events,{wrongPerson:status.kind==='match'&&status.id!==lockedId||observation.issue==='驾驶员身份未确认'&&observation.ready})
      const siteAlerts=[]
      if(siteAlerts.length||qualityAlerts.length)alertSound.notify([...siteAlerts,...qualityAlerts],{identityConfirmed:false,anonymousConfirmed:!!anonymousLive})
      if(qualityAlerts.length){
       render();lastRender=now
       // Do not capture/store screenshots of unverified people; keep timestamps, type and duration only.
       persist(t);lastSave=now
      }
      if(now-lastSave>=5000){persist(t);lastSave=now}
      framesSeen.complete(Date.now());if(now-lastRender>=220){render();lastRender=now}
      return
     }
     anon.reset();anonymousLive=null;recentConcern=null;identityQuality.reset();poseLimited=false;poseTrack.strong(m,now);identityWasValid=true
     const behaviorEligible=Boolean(m.region?.identitySeparated)
     if(behaviorWasEligible&&!behaviorEligible){
      identityEpoch++;behaviorTracker.reset();yoloClient.close();yoloClient=createYoloClient()
     }
     behaviorWasEligible=behaviorEligible
     m.identityEpoch=identityEpoch;m.identityId=lockedId;m.poseDebug=poseDebug
     sent=m.region?.identitySeparated?yoloClient.sample(frame,now,t.n,t.last):null
    }
    if(mode===1&&yoloClient.covered(m,now)){
     interruptVideo();sent=null
     // 口罩下方的嘴部与姿态可能是跟踪器推算的，不能据此写入低头、疲劳或哈欠记录
     m={...blank(),ms:m.ms,region:m.region,faceCount:m.faceCount,segmentation:m.segmentation,
      faceBlocked:true,maskConfirmed:true,issue:'人脸被遮挡'}
    }
    const count=t.events.length
    let fresh,upgrades=[]
    if(mode===1){
     fresh=yoloClient.take()
     const latest=yoloClient.latest,status=yoloClient.connection
     // 补充定位只用于复核近口行为和遮挡，不能替代有效的面部指标或延长有效监测时间
     m.located=false
     if(m.locate)visibility.review(m,m.located?latest.location:null,yoloClient.clearFace)
     const present=m.valid||m.located
     const waiting=m.locate&&!m.faceCount&&!m.maskConfirmed
     if(!present){lastLoss=now;if(!waiting)lastConflict=now}
     if(!m.region?.identitySeparated||status==='不可用'||status==='响应过慢')behaviorTracker.reset()
     else if(!present){
      // 杯底短时挡住正脸时只保留上一次近口位置，其他座位、遮挡镜头和停帧均立即断开
      if(waiting)behaviorTracker.suspend(now)
      else behaviorTracker.reset()
     }
     // 等待补充定位时，允许当前帧自己的单人定位结果生效。不能跨越多脸冲突或镜头遮挡
     const visible=Boolean(m.region?.identitySeparated&&sameIdentityEpoch(latest,m,lockedId,identityEpoch)&&driverVisible(latest,m,lastLoss,lastConflict,now))
     const assigned=visible&&fresh===latest
     if(visible&&m.located&&m.issue==='人脸关键点不可用'&&latest.location?.down&&
        !latest.boxes.some(b=>b.en==='drinking'||b.en==='smoking'))m.downAt=latest.at
     const result=behaviorTracker.update(assigned?fresh:null,now,t.n)
     upgrades=result.upgraded
     m.yoloObserved=Boolean(visible)
     m.yoloAlerts=result.active.map(({name,severity,triggerIndex})=>({name,severity,triggerIndex}))
     const labels=visible?latest.boxes.map(b=>b.en==='seatbelt'?'检测到安全带':b.cn+(b.candidate&&!b.confirmed?'待复核':'')):[]
     if(latest){
      m.seatbelt=Boolean(visible&&latest.boxes.some(b=>b.en==='seatbelt'))
      const pending=latest.unassigned.length||(!visible&&latest.boxes.length)
      if(pending)labels.push('其他区域检出 · 待复核')
      m.behavior=[...new Set(labels)].join('、')||(present?'未检出行为':'驾驶员未确认')
     }else m.behavior=m.region?.identitySeparated?'YOLO '+status:'多人行为归属不明确 · 暂停行为判定'
     if(marks&&visible)drawYolo(ctx,latest)
     t.events.push(...result.added)
    }
    if(mode===1){m.observationAvailable=!!m.valid&&!m.identityPaused;if(!m.observationAvailable)m.observationCause=m.issue||"驾驶员身份观察受限"}
    const localUpgrades=measure(t,m,now,t.personalized?driver.ref:null)
    if(mode===1){
     // 每次发送独立持有该帧的指标，异步响应不能套用后一帧的驾驶员位置
     if(sent)Object.assign(sent,m)
     framesSeen.complete(Date.now())
    }
    alertSound.reconcile(currentRiskState(t,true).events)
    const pending=[...t.events.slice(count).filter(e=>e.alert),...upgrades,...localUpgrades]
    if(pending.length){
     alertSound.notify(pending,{identityConfirmed:mode!==1||Boolean(m.valid&&m.identityId===lockedId)})
     render()
     const task=captureEvidence(pending.filter(e=>!isQualityAlert(e)||m.observationAvailable!==false),mode,fresh,now,frame)
     savingEvidence=task
     await task
     if(savingEvidence===task)savingEvidence=null
     if(serial!==token)return
    }
    if(pending.length||now-lastSave>=5000){persist(t);lastSave=now}
    if(!pending.length&&now-lastRender>=220)render()
    if(pending.length||now-lastRender>=220)lastRender=now
   }catch(err){if(serial===token){notice('监控中断 · '+err.message);stop(true)}}
   finally{if(serial===token&&run)timer=setTimeout(tick,Math.max(0,wait-(performance.now()-before)))}
  }
  tick()
 }catch(err){
  if(serial!==token)return
  release();run=false;source.disabled=false;if(startupPrevious){s=startupPrevious;startupPrevious=null}notice('未启动 · '+(mode===1?'请检查摄像头权限和模型加载。':'')+err.message);render()
 }finally{id('start').disabled=false}
}
id('start').onclick=()=>{if(run)return stop();if(source.disabled){release();source.disabled=false;if(startupPrevious){s=startupPrevious;startupPrevious=null}render();notice('已取消启动。');return}if(alertSound.enabled)alertSound.resume().catch(()=>notice('浏览器尚未启用声音，请重新开启预警声音。'));return drivers.confirm(true)}
id('pause').onclick=()=>{if(run&&s.source==='演示回放'){paused=!paused;render()}}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&run)persist(s)})
window.addEventListener('pagehide',()=>{
 if(run)finish(true)
 run=false;paused=false;source.disabled=false
 drivers.exit();release()
})
window.addEventListener('pageshow',e=>{if(e.persisted)route()})
const rememberedDriver=drivers.active();if(rememberedDriver)activate(rememberedDriver);else route()
