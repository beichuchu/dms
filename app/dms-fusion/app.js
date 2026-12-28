import {session,measure,demo,camera,loadFace,faceDevice,stats,types,flaggedMetrics,videoFrames,maxFrameGap,totalTicks,observedTicks,evidenceAt,blank} from './engine.js'
import {answerTrip,eventLevel,relativeTime} from './report-assistant.js'
import {cloudReport} from './cloud-report.js'
import {bindConnection,connectionMarkup,returnedReport} from './assistant-connection.js'
import {driverUI} from './drivers.js'
import {weekly} from './weekly.js'
import {createBehaviorTracker,createYoloClient,drawYolo,yoloEvidence,driverVisible} from './yolo.js'
import {createVisibility} from './visibility.js'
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
let framesSeen,visibility,savingEvidence,stopping=false
const sourceLabel=t=>t.source==='演示回放'?'演示回放（模拟数据）':t.source
const interval=t=>Math.round(totalTicks(t)*100)
source.selectedIndex=1
source.onchange=()=>render()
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
const drivers=driverUI({id,html,esc,btn,modal,notice,activate,current:()=>driver,busy:()=>run||source.disabled,removeData,begin,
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
  if(page==='reports'||page==='agent')route()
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
function chip(v,hot){return '<span class="chip '+(['未判定','观察中'].includes(v)?'unknown':hot?'warn':'safe')+'">'+esc(v)+'</span>'}
// 共享毫秒时间轴，低帧率和断流也按真实位置绘制
const percent=(t,at)=>Math.min(100,Math.max(0,(at-t.id)/Math.max(1,interval(t))*100))
function paths(t,points,k){
 let connected=false,path=''
 for(const m of points){
  if(!Number.isFinite(m[k])){connected=false;continue}
  path+=(connected?'L':'M')+(percent(t,m.at)*8).toFixed(2)+' '+(100-m[k]*100).toFixed(1)+' '
  connected=true
 }
 return path
}
function chartLines(t){
 const a=t.samples,step=Math.max(1,Math.ceil(a.length/800))
 const points=a.filter((m,i)=>i%step===0||i===a.length-1||m.valid!==a[i-1]?.valid||
  Number.isFinite(m.f)!==Number.isFinite(a[i-1]?.f))
 return ['f','d'].map((k,i)=>'<path d="'+paths(t,points,k)+'" stroke="'+(i?'#ed925d':'#5075eb')+'" stroke-width="2" vector-effect="non-scaling-stroke" fill="none"/>').join('')
}
function chartPin(t,e,i,full=false){
 const at=evidenceAt(e),label=esc(e.name)+' '+clock(at)
 const value=Math.max(e.metrics.fatigue??0,e.metrics.distraction??0)
 return '<button class="pin '+(e.alert?'hot':'')+'" data-risk="'+riskStyle(e)+'" title="'+label+'" aria-label="'+label+'" style="left:'+percent(t,at)+'%;bottom:'+value*100+'%" data-action="'+(full?'point':'event')+i+'"></button>'
}
const chartScale=t=>[0,.25,.5,.75,1].map(v=>'<small>'+clock(t.id+v*interval(t))+'</small>').join('')
function chart(t,full=false){
 const heading='<div class="between"><h2>风险趋势</h2><span class="legend">● 疲劳　<span class="orangeText">● 分心</span></span></div>'
 if(!t.samples.length)return heading+'<div class="empty">等待有效观测</div>'
 const pins=t.events.map((e,i)=>chartPin(t,e,i,full)).join('')
 return heading+'<div class="plot">'+[0,50,100].map(v=>'<label style="bottom:'+v+'%">'+v+'</label>').join('')+'<svg viewBox="0 0 800 100" preserveAspectRatio="none">'+chartLines(t)+'</svg>'+pins+'</div><div class="between scale">'+chartScale(t)+'</div>'
}
const riskStyle=e=>!e.alert?'':eventLevel(e)==='高风险'?'danger':'warning'
function row(e,i,action='event'){
 return '<button class="event" data-risk="'+riskStyle(e)+'" data-action="'+action+i+'"><i class="'+(e.alert?'hot':'')+'"></i><span><b>'+esc(e.name)+'</b><small>'+clock(evidenceAt(e))+'　·　'+(e.len/10).toFixed(1)+' 秒</small></span>'+chip(e.ack?'已确认':e.alert?e.severity||'预警':'普通事件',e.alert&&!e.ack)+' ›</button>'
}
// 缓存只属于当前实时页面，不能随行程写入历史库。长行程保留全部事件和可点击标记
let liveView
function refreshLiveEvents(t){
 const feed=id('feed'),trend=id('trend')
 const reset=liveView?.trip!==t||liveView.feed!==feed||liveView.trend!==trend||t.events.length<liveView.rows.length
 if(reset)liveView={trip:t,feed,trend,rows:[]}
 const cache=liveView
 const replaceList=reset||cache.filter!==filter
 const replacePlot=reset||(!cache.plot&&t.samples.length>0)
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
  const e=t.events[i],prev=cache.rows[i],at=evidenceAt(e)
  const marker=!prev||prev.at!==at||prev.severity!==e.severity
  if(!marker&&prev.len===e.len&&prev.ack===e.ack)continue
  cache.rows[i]={at,len:e.len,ack:e.ack,severity:e.severity}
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
 id('cameraWaiting').hidden=run
 id('cameraWaiting').textContent=source.selectedIndex===0?'演示回放 · 模拟数据 · 不调用摄像头':'摄像头待启动 · 请确认驾驶员后启动监控'
 const m=s.last,a=stats(s),d=details(m),title=s.preview?'等待启动':run?paused?'已暂停':'监控中':'已结束'
 const origin=s.preview?source.options[source.selectedIndex].text:sourceLabel(s)
 html('stamp',date(s.id)+'　 /　'+esc(origin));html('state','<i class="dot"></i>'+esc(origin)+' · '+title)
 html('originName',esc(origin));html('start',run?'■　停止监控':'▶　启动监控');id('start').classList.toggle('stop',run)
 if(page==='analysis'&&review===s){updateAnalysis();return}
 if(page!=='live')return
 html('scores',cards([['疲劳评分',d.疲劳评分||'—'],['分心评分',d.分心评分||'—'],['闭眼占比 · PERCLOS',d.PERCLOS||'—'],['有效监测时长',duration(s.valid)]]))
 html('track',m.stalled?'视频停帧':m.issue?'画面待复核':m.valid?(s.source==='演示回放'?'30秒循环':'●　人脸跟踪中'):m.faceCount?'请将驾驶员置于画面中央':'等待人脸');html('clock',title+'　'+clock(run&&m.stalled?Date.now():m.at||s.id))
 html('pose',m.valid?'俯仰 / 偏航 / 侧倾　'+d['俯仰 / 偏航 / 侧倾']:'无有效观测')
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
 html('latency',m.stalled?'视频停帧':latency.join(' · ')||'暂无数据');html('runtime',duration(run&&m.stalled?(Date.now()-s.id)/100:totalTicks(s)))
 id('pause').hidden=!(run&&s.source==='演示回放')
 html('pause',s.preview?'▶　播放示例':paused?'▶　继续回放':'Ⅱ　暂停回放')
 const currentRisks=!run?[]:s.remote&&m.valid?[
  ...(Array.isArray(m.activeAlerts)?m.activeAlerts:[]),
  ...s.events.filter(e=>e.alert&&e.at<=m.at&&e.at+e.len*100>m.at).map(e=>e.name)
 ]:[...Object.keys(s.active),...(m.yoloAlerts||[]).map(e=>e.name)]
 if(run&&m.visibilityAlert)currentRisks.unshift(m.visibilityAlert)
 const frameRisks=[...new Set(currentRisks)]
 const frameAlert=id('frameAlert')
 frameAlert.hidden=!frameRisks.length
 frameAlert.dataset.level=m.level==='高风险'?'danger':'warning'
 html('frameAlert',frameRisks.length?'<span class="alertIcon" aria-hidden="true">!</span><div><strong>'+esc(frameRisks.join(' · '))+'</strong><small>'+(m.level==='高风险'?'高风险':'预警')+' · 请关注驾驶安全</small></div>':'')
 const activeQuality=run&&s.visibility?.event
 const evt=activeQuality&&!activeQuality.ack?activeQuality:!s.remote&&s.events.findLast(e=>e.alert&&!e.ack)
 html('level',chip(run&&yoloClient&&m.level==='正常'&&!m.yoloObserved?'仅面部 · 正常':m.level||'未判定',Boolean(m.level&&m.level!=='正常')))
 if(evt)id('risk').dataset.alert=(evt.severity||evt.metrics.level)==='高风险'?'danger':'warning'
 else delete id('risk').dataset.alert
 html('risk','<div class="between"><b>'+(evt?'待确认 · '+esc(evt.name):'无待确认预警')+'</b>'+(evt?ackButton(evt,s.events.indexOf(evt),'text-button'):'')+'</div><p class="muted">'+(evt?clock(evidenceAt(evt))+'　'+esc(evt.reason):'请持续关注驾驶员状态。')+'</p>')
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
  '头姿':m.valid?'俯仰 '+m.pitch.toFixed(1)+'° / 偏航 '+m.yaw.toFixed(1)+'° / 侧倾 '+m.roll.toFixed(1)+'°':m.headDown?'疑似低头 · 补充定位':'—',
  '监测画面':m.stalled?'视频停帧':m.issue||(m.segmentation==='运行中'?'未见明显遮挡':'—'),
  '遮挡分割':m.segmentation==='运行中'&&visibility?.device?m.segmentation+' · '+visibility.device:m.segmentation||'—',
  ...(run&&yoloClient?{'人脸关键点':faceDevice(),'行为推理设备':yoloClient.latest?.deviceName||'等待结果'}:{}),
  '人脸':m.valid?(m.faceCount>1?'中央驾驶员 · 共'+m.faceCount+'人':'已跟踪'):m.located?'仅补充定位 · 无关键点':'未跟踪','有效观测':total?Math.round(100*observed/total)+'%':'—',
  '行为识别':m.behavior||'—',
  '安全带':s.source==='本机摄像头'&&!s.preview?(m.seatbelt?'已检出':'未确认'):'—',
  '连续闭眼':m.valid&&!m.eyeBlocked?(s.closed/10).toFixed(2)+' 秒':'—','眨眼 / 慢眨眼':(a.counts.眨眼||0)+' / '+(a.counts.慢眨眼||0),
  '哈欠':(a.counts.哈欠||0)+' 次','视线偏离':gazeUnknown?'—':['前方','正视','未触发偏离'].includes(m.gaze)?'否':'是',
  '低头 / 仰头':m.valid?((m.headDown??m.pitch>20)?'是 / 否':m.pitch< -20?'否 / 是':'否 / 否'):m.headDown?'是 / —':'—',
  '持续转头':!m.valid?'—':s.remote?(flags.has('持续转头')||m.sustainedTurn===true?'是':m.sustainedTurn===false?'否':'—'):(m.turning?'是':'否')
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
function ackButton(e,i,style){
 return btn('确认已关注','ack'+i,style).replace('<button','<button data-evidence-at="'+evidenceAt(e)+'"')
}
async function snapshot(mode){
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
  draw.drawImage(video,0,0,c.width,c.height)
  draw.drawImage(canvas,0,0,c.width,c.height)
 }
 return c.toDataURL('image/jpeg',.65)
}
// 本地事件保留触发帧，行为事件保留发出推理请求时的JPEG
async function captureEvidence(events,mode,frame,at){
 const local=events.filter(e=>e.detector!=='YOLO'),yolo=events.filter(e=>e.detector==='YOLO')
 for(const group of [local,yolo]){
  if(!group.length)continue
  try{
   const image=group===local?await snapshot(mode):await yoloEvidence(frame)
   for(const e of group){e.image=image;e.imageAt=group===local?at:frame.at}
  }catch{notice('风险事件已记录，但本次画面截图失败。')}
 }
}
async function inspect(t,i){
 if(!await hydrate(t))return
 const e=t.events[i]
 inspectedTrip=t
 const previous=e.warningEvidence
 const prior=previous?'<details><summary>查看初次预警 · '+clock(previous.at)+'</summary>'+evidence(t,{...previous,name:e.name})+'<p>'+esc(previous.reason)+'</p>'+(e.warningAck?'<p>初次确认 · '+date(e.warningAck)+'</p>':'')+'</details>':''
 const timing='<p>'+esc(sourceLabel(t))+' · 起始 '+date(e.at)+'　持续 '+(e.len/10).toFixed(1)+' 秒</p>'
 modal(e.name,evidence(t,e)+prior+timing+'<p>'+esc(e.reason)+'</p><div class="metrics">'+metric(details(e.metrics))+'</div>'+(e.ack?'<p>已确认 · '+date(e.ack)+'</p>':e.alert&&t===s&&!t.remote?ackButton(e,i,'primary'):'')+btn('定位到时间轴','locate'+i))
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
async function acknowledge(i,shownAt){
 const t=s,e=t.events[i]
 if(!e||t.remote||e.ack||!await hydrate(t)||t!==s)return
 // 查看初次证据期间风险可能已升级，应先显示新证据再由用户确认
 if(shownAt!==evidenceAt(e))return inspect(t,i)
 e.ack=Date.now();persist(t);$('dialog').close();render()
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
 html('report','<div class="between"><h2>'+esc(name)+' · '+esc(sourceLabel(t))+' · '+date(t.id)+'</h2><div class="row">'+btn('事件回放','historyReplay')+btn('让助手分析','analyzeReport')+exportOptions+btn('导出报告','export','primary')+'</div></div><div class="metrics">'+metric({'有效监测':duration(observedTicks(t)),'预警次数':a.alerts,'风险时长占比':a.ratio,'总时长':duration(totalTicks(t)),'未判定时长':duration(Math.max(0,totalTicks(t)-observedTicks(t))),'行为检测可用':t.timing&&t.source==='本机摄像头'?duration(t.yoloValid):'—'},new Set(a.alerts?['预警次数']:[]),t.events.some(e=>riskStyle(e)==='danger'))+'</div>'+reportAlerts(t)+'<div id="historyPlot">'+chart(t)+'</div><h3>分类次数</h3><div class="metrics">'+reportCounts(t,a.counts)+'</div><h3>驾驶建议</h3><p class="answer">'+a.advice+'</p><small>'+(t.interrupted?'本次监控中断，已恢复至最近一次保存。':'')+(t.timing?'风险占比为有效监测期间处于预警或高风险的时长占比。':'历史记录沿用原有采样统计。')+'行为检测可用时长独立统计。报告和导出文件可能包含关键帧，仅供功能验证。</small>')
 id('report').insertAdjacentHTML('beforeend','<h3>风险画面记录</h3><div class="evidenceList">'+t.events.map((e,i)=>e.alert?'<button data-risk="'+riskStyle(e)+'" data-action="event'+i+'"><span class="riskTag">'+esc(eventLevel(e))+(e.ack?' · 已确认':'')+'</span>'+evidence(t,e)+'</button>':'').join('')+'</div>')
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
 html('agent','<section class="panel stack"><div class="between"><h2>驾驶安全助手 · '+esc(name)+'</h2><span class="chip" id="agentMode">本地报告分析</span></div><div class="row"><label>分析行程 <select id="context">'+trips.map(item=>'<option value="'+item.id+'">'+esc(sourceLabel(item))+' · '+date(item.id)+(item.end?'':'（监控中）')+'</option>').join('')+'</select></label>'+(agentDriverId!=null&&driver?btn('切回当前驾驶员','agentCurrent'):'')+'</div>'+connectionMarkup+'<div class="row">'+['这趟最值得回看哪次？','手机相关事件有几次？','和上次对比','总结本次行程'].map(q=>btn(q,'ask'+q)).join('')+'</div><div id="chat" class="chat stack" aria-live="polite"></div><form><input required maxlength="500" aria-label="提问" placeholder="询问事件、指标或历史变化"><button class="primary">发送</button></form></section>')
 const picker=id('context')
 picker.value=String(t.id)
 picker.onchange=()=>{agentTripId=Number(picker.value);agentFocus=null;chat=[];showChat()}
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
 const body={question,provider,report:cloudReport(trip,focus),previous:cloudReport(previous,null,local)}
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
 if(local||custom){
  const heading=local?'Qwen解读':'自定义模型解读，请与报告核对'
  entry.text=facts.text+'\n\n'+heading+'\n'+result.answer
 }else entry.text=result.answer
 const evidence=result.evidence.filter(i=>Number.isInteger(i)&&trip.events[i]).map(index=>({trip,index}))
 entry.evidence=(local||custom&&!evidence.length)&&facts.evidence.length?facts.evidence:evidence
 entry.label+=' · '+({qwen:'离线Qwen',compatible:'自定义API',chatgpt:'ChatGPT',api:'OpenAI'})[provider]+' · '+result.model
 if(local&&result.deviceName)entry.label+=' · '+(result.device==='cpu'?'CPU':'GPU · '+result.deviceName)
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
 let answer=answerTrip(trip,question,{previous,focus})
 if((provider==='qwen'||provider==='compatible')&&answer.needsIntent)answer=answerTrip(trip,'总结本次行程')
 if(answer.evidence.length===1)agentFocus=answer.evidence[0]
 const entry={question,...answer,label:sourceLabel(trip)+' · '+date(trip.id)}
 chat.push(entry)
 showChat()
 if(/^(?:帮我|请)?(?:关闭|启动|取消|停止|控制|确认已关注|删除)/.test(question))return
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
 if(k.startsWith('ack'))acknowledge(i,Number(b.dataset.evidenceAt))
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
  if(Number.isFinite(i)){seekTo(t.events[i])}
  scrollTo(0,0)
 }
}

id('docs').onclick=()=>modal('监控来源与数据说明','<p>默认使用本机摄像头。请让驾驶员保持在画面中央，多人时按位置选择驾驶员。人脸无法确定时，画面中的行为仅作复核提示，不计入个人预警。演示回放使用模拟数据，不访问摄像头。</p><p>仅将采样图传给本机YOLO服务。手机使用、吸烟等按连续的检测结果计时，安全带仅显示正向检出。响应超过950毫秒的结果不参与预警。人脸监测与行为检测分别显示可用情况。</p><p>本机按实际新帧间隔计时，间隔超过750毫秒会中断累计。PERCLOS为最近最多600个有效样本中闭眼样本的比例，个人闭眼阈值取睁眼与闭眼参考值的中点，默认0.20。行程、指标和告警关键帧保存在本机浏览器，导出文件也可能包含人脸。未保存完整视频。仅供测试。</p>')
function release(){
 clearTimeout(timer);serial++
 framesSeen?.close();framesSeen=null
 visibility?.close();visibility=null
 stream?.getTracks().forEach(track=>track.stop());stream=null;video.srcObject=null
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
async function begin(){
 if(!driver||run||source.disabled)return
 if(agentDriverId===null)resetAgent(null,null)
 if(soundOn){try{await soundReady()}catch{notice('提示音不可用。')}}
 notice('');const mode=source.selectedIndex,token=++serial
 source.disabled=id('start').disabled=true;html('start','正在连接…')
 document.body.dataset.monitoring='true'
 const t=session(source.value)
 t.driverId=driver.id;t.driverName=driver.name;t.driverCode=driver.code
 t.personalized=mode===1&&!!driver.ref
 const behaviorTracker=mode===1?createBehaviorTracker():null
 try{
  if(mode===1){
   const cameraStream=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
   if(token!==serial){cameraStream.getTracks().forEach(track=>track.stop());return}
   stream=cameraStream;video.srcObject=stream
   visibility=createVisibility()
   // 两个模型并行启动，分割预热过慢时仍可先开始正常监控
   const prepared=Promise.race([visibility.prepared,new Promise(resolve=>setTimeout(resolve,5000))])
   await Promise.all([video.play(),loadFace(false),prepared])
   if(token!==serial)return
   // 首次检测到脸时才会构建关键点计算图，预热帧不计入行程、帧率和事件
   if(faceDevice()==='GPU')camera(video,ctx,false,false)
   framesSeen=videoFrames(video);yoloClient=createYoloClient()
  }else if(mode===0){
   const art=await fetch('./cabin.svg')
   if(!art.ok)throw Error('无法加载演示图')
   id('art').innerHTML=await art.text()
  }else throw Error('不支持该监控来源')
  if(token!==serial)return
  s=t;t.id=Date.now()
  let lastArrival=t.id,lastSave=0,lastLoss=0,lastConflict=0,lastStallUpdate=0,lastRender=0
  run=true;paused=false;filter=0
  id('art').hidden=mode!==0;video.hidden=mode!==1;canvas.hidden=mode!==1
  if(page!=='live')location.hash='live'
  render()
  // 停帧和长间隔均中止上一段推理，避免旧响应在恢复后进入新事件
  function interruptVideo(){
   behaviorTracker.reset();yoloClient.close();yoloClient=createYoloClient();visibility.reset()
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
     if(now-lastArrival>maxFrameGap&&!t.last.stalled)interruptVideo()
     lastArrival=now
    }
    const marks=id('marks').checked
    const sent=mode===1?yoloClient.sample(video,now,t.n,t.last):null
    let m=mode===0?demo(t.n):camera(video,ctx,marks,false,visibility)
    if(mode===1&&yoloClient.covered(m,now)){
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
     m.located=Boolean(m.locate&&latest?.located&&now-latest.at<=550)
     if(m.locate)visibility.review(m,m.located?latest.location:null,yoloClient.clearFace)
     const present=m.valid||m.located
     const waiting=m.locate&&!m.faceCount&&!m.maskConfirmed
     if(!present){lastLoss=now;if(!waiting)lastConflict=now}
     if(status==='不可用'||status==='响应过慢')behaviorTracker.reset()
     else if(!present){
      // 杯底短时挡住正脸时只保留上一次近口位置，其他座位、遮挡镜头和停帧均立即断开
      if(waiting)behaviorTracker.suspend(now)
      else behaviorTracker.reset()
     }
     // 等待补充定位时，允许当前帧自己的单人定位结果生效。不能跨越多脸冲突或镜头遮挡
     const visible=driverVisible(latest,m,lastLoss,lastConflict,now)
     const assigned=visible&&fresh===latest
     if(visible&&m.located&&m.issue==='人脸关键点不可用'&&latest.location?.down&&
        !latest.boxes.some(b=>b.en==='drinking'||b.en==='smoking'))m.downAt=latest.at
     const result=behaviorTracker.update(assigned?fresh:null,now,t.n)
     upgrades=result.upgraded
     m.yoloObserved=Boolean(latest)
     m.yoloAlerts=result.active.map(({name,severity})=>({name,severity}))
     const labels=visible?latest.boxes.map(b=>b.en==='seatbelt'?'检测到安全带':b.cn+(b.candidate&&!b.confirmed?'待确认':'')):[]
     if(latest){
      m.seatbelt=Boolean(visible&&latest.boxes.some(b=>b.en==='seatbelt'))
      const pending=latest.unassigned.length||(!visible&&latest.boxes.length)
      if(pending)labels.push('其他区域检出 · 待复核')
      m.behavior=[...new Set(labels)].join('、')||(present?'未检出行为':'驾驶员未确认')
     }else m.behavior='YOLO '+status
     if(marks&&visible)drawYolo(ctx,latest)
     t.events.push(...result.added)
    }
    const localUpgrades=measure(t,m,now,t.personalized?driver.ref:null)
    if(mode===1){
     // 每次发送独立持有该帧的指标，异步响应不能套用后一帧的驾驶员位置
     if(sent)Object.assign(sent,m)
     framesSeen.complete(Date.now())
    }
    const pending=[...t.events.slice(count).filter(e=>e.alert),...upgrades,...localUpgrades]
    if(pending.length){
     alarmTone(pending.some(e=>e.severity==='高风险'))
     render()
     const task=captureEvidence(pending,mode,fresh,now)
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
  release();run=false;source.disabled=false;notice('未启动 · '+(mode===1?'请检查摄像头权限和模型加载。':'')+err.message);render()
 }finally{id('start').disabled=false}
}
id('start').onclick=()=>run?stop():drivers.confirm(true)
id('pause').onclick=()=>{if(run&&s.source==='演示回放'){paused=!paused;render()}}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&run)persist(s)})
window.addEventListener('pagehide',()=>{
 if(run)finish(true)
 run=false;paused=false;source.disabled=false
 drivers.exit();release()
})
window.addEventListener('pageshow',e=>{if(e.persisted)route()})
route()
