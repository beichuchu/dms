import {camera,loadFace,videoFrames,maxFrameGap} from './engine.js'
import {template,stableIdentity,captureFrame,inspectFrame,calibrationIdentity,faceMatch,conflictingIdentity,duplicateIdentity,verificationStatus} from './identity-lock.js'
const key='fleetwise.drivers.v1',activeKey='fleetwise.active-driver.v1'
const steps=[
 ['自然睁眼','正对镜头，放松表情，自然睁眼并合拢嘴唇。',m=>m.ear>.14&&m.mar<.32&&Math.abs(m.yaw)<17],
 ['闭眼','保持头部不动，轻轻闭上双眼约一秒。采集完成会有提示音。',(m,a)=>m.ear<a[0].ear*.71],
 ['张嘴','睁眼看向镜头，自然张大嘴巴。',(m,a)=>m.mar>a[0].mar+.22],
 ['正视','合上嘴，保持水平视线，正视前方。',(m,a)=>Math.abs(m.yaw)<13&&Math.abs(m.pitch)<18&&Math.abs(m.roll)<12&&m.ear>a[0].ear*.75&&m.mar<a[0].mar+.15],
 ['轻微转头','向左或右缓慢转头约 15°，停留一秒。',(m,a)=>Math.abs(m.yaw-a[3].yaw)>10&&Math.abs(m.yaw-a[3].yaw)<36]
]
export function reference(frames){
 const median=k=>frames.map(m=>m[k]).sort((a,b)=>a-b)[Math.floor(frames.length/2)]
 const fields=['ear','mar','pitch','yaw','roll']
 if(frames.every(m=>Number.isFinite(m.noseRatio)))fields.push('noseRatio')
 return Object.fromEntries(fields.map(k=>[k,+median(k).toFixed(3)]))
}
export function calibrate(a){
 const [open,closed,mouth,front,turn]=a
 return {open:open.ear,closed:closed.ear,rest:open.mar,mouth:mouth.mar,pitch:front.pitch,yaw:front.yaw,roll:front.roll,
  ...(Number.isFinite(front.noseRatio)?{noseRatio:front.noseRatio}:{}),turn:Math.abs(turn.yaw-front.yaw),at:Date.now()}
}
export function driverUI({id,html,esc,btn,modal,notice,activate,current,busy,removeData,begin,prepareMonitoring,viewReports}){
 let profiles=JSON.parse(localStorage.getItem(key)||'[]'),focus,cleanup,epoch=0
 const close=()=>document.querySelector('dialog').close()
 const freshProfiles=()=>JSON.parse(localStorage.getItem(key)||'[]')
 const label=p=>esc(p.name)+' · '+esc(p.code)
 const portrait=p=>'<span class="portrait">'+esc(Array.from(p.name)[0])+'</span>'
 const status=p=>p.ref?'已校准':'待校准'
 const save=next=>{try{localStorage.setItem(key,JSON.stringify(next));profiles=next;return true}catch{notice('无法保存档案，请允许本站使用本地存储。');return false}}
 function exit(){
  epoch++;cleanup?.();cleanup=null
  id('start').hidden=false;id('source').hidden=false;id('identity').disabled=false
 }
 function select(p){
  if(busy())return notice('请先停止监控再切换驾驶员。')
  try{if(p)localStorage.setItem(activeKey,p.id);else localStorage.removeItem(activeKey)}
  catch{return notice('无法保存当前驾驶员，请检查本机浏览器存储。')}
  focus=p?.id;activate(p)
 }
 function manage(){
  exit()
  const p=current()||profiles.find(x=>x.id===focus)||profiles[0]
  const lock=busy()?' disabled':''
  const action=(text,k,cls='')=>btn(text,k,cls).replace('<button','<button'+lock)
  const top='<div class="between"><h2>本机档案　'+profiles.length+'</h2>'+action('＋ 新建用户','userAdd','primary')+'</div>'
  const privacy='<p class="muted">校准仅保存参考值。行程及告警关键帧保存在本机浏览器，导出的报告可能含驾驶员图像。系统不保存连续视频；仅本人自愿录入时保存本机身份模板。</p>'
  if(!p){
   html('drivers','<section class="panel stack driverEmpty"><svg viewBox="0 0 120 100" fill="none" stroke="currentColor" stroke-width="3"><rect x="9" y="12" width="102" height="76" rx="14" fill="#e7efff"/><circle cx="45" cy="41" r="12" fill="white"/><path d="M24 71q21-31 42 0M75 40h21M85 30v20M77 65h16"/></svg><h2>建立第一份驾驶员档案</h2><p>完成一次五步面部采集，同时设置本机身份与个人校准参数。</p>'+action('＋ 新建用户','userAdd','primary')+privacy+'</section>')
   return
  }
  focus=p.id
  const r=p.ref,conflict=duplicateIdentity(p,profiles)
  const ref=r?'<div class="metrics">'+Object.entries({'睁眼 / 闭眼 EAR':r.open+' / '+r.closed,'闭合 / 张嘴 MAR':r.rest+' / '+r.mouth,'正视俯仰 / 偏航 / 侧倾':[r.pitch,r.yaw,r.roll].map(v=>v.toFixed(1)+'°').join(' / '),'转头幅度':r.turn.toFixed(1)+'°'}).map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div><small>上次校准　'+new Date(r.at).toLocaleString('zh-CN')+'</small>':'<p class="answer">还未采集个人参考值。本机监控将使用默认参数。</p>'
  html('drivers','<div class="driverGrid"><section class="panel stack">'+top+profiles.map(x=>'<button class="profile '+(x.id===current()?.id?'active':'')+'" data-action="userView'+x.id+'">'+portrait(x)+'<span><b>'+esc(x.name)+'</b><small>'+esc(x.code)+' · '+status(x)+(x.id===current()?.id?' · 当前':'')+'</small></span></button>').join('')+'</section><section class="panel stack driverInfo"><div class="between"><div class="row">'+portrait(p)+'<div><h2>'+esc(p.name)+'</h2><small>驾驶员编号　'+esc(p.code)+'</small></div></div>'+action('编辑档案','userEdit')+'</div><div class="between"><h3>个人校准参数</h3><span class="chip '+(r?'safe':'warn')+'">'+status(p)+'</span></div>'+ref+'<div class="row">'+action(r&&template(p)?'重新采集（身份与校准）':r?'补录身份并重新校准':'开始采集（身份与校准）','userCapture','primary')+action('查看个人报告','userSelect')+(r?action('清除校准数据','userClear','stop'):'')+'</div>'+'<div class="between"><h3>本机身份状态</h3><span class="chip">'+(conflict?'身份重复 · 需重新采集':template(p)?'已录入':'未录入')+'</span></div>'+(conflict?'<p class="notice">该身份模板与其他档案冲突，请由该驾驶员本人重新采集。原档案及报告不会被自动删除。</p>':'')+(template(p)?'<div class="row">'+action('仅删除身份模板','userIdentityRemove','stop')+'</div>':r?'<small>补录身份需要使用上方统一入口重新完成五步校准。</small>':'')+privacy+'<div class="between"><small>删除档案会同时移除该用户的本地报告。</small>'+action('删除档案','userDelete','stop')+'</div></section></div>')
 }
 function edit(p){
  let number=1
  while(profiles.some(x=>x.code.toUpperCase()==='D-'+String(number).padStart(3,'0')))number++
  modal(p?'编辑驾驶员档案':'新建驾驶员','<form id="profileForm"><label>姓名<input name="driver" required maxlength="24" placeholder="请输入姓名" value="'+esc(p?.name||'')+'"></label><label>驾驶员编号<input name="code" required maxlength="32" value="'+esc(p?.code||'D-'+String(number).padStart(3,'0'))+'"></label><small>编号用于区分同名驾驶员。'+(p?'':'保存后将进入面部采集，可稍后再校准。')+'</small><p class="notice" id="formError"></p><button class="primary">'+(p?'保存修改':'保存并进入采集 →')+'</button></form>')
  id('profileForm').onsubmit=e=>{
   e.preventDefault()
   const form=new FormData(e.target),name=form.get('driver').trim(),code=form.get('code').trim()
   if(!name||!code||profiles.some(x=>x.id!==p?.id&&x.code.toLowerCase()===code.toLowerCase()))return html('formError','请填写姓名并使用唯一的驾驶员编号。')
   const next={...(p||{id:crypto.randomUUID()}),name,code}
   if(!save(p?profiles.map(x=>x===p?next:x):[...profiles,next]))return
   close();focus=next.id
   if(!p||p.id===current()?.id)select(next)
   if(!p)capture(next);else manage()
  }
 }
 async function capture(p){
  exit();const token=epoch,captureId=p.id
  id('start').hidden=id('source').hidden=id('identity').disabled=true
  let step=0,frames=[],answers=[],media,interval,sound,framesSeen,identityRun,identityControl,identityPending=false,attempt=0,lastIdentityAt=-Infinity
  html('drivers','<section class="panel stack"><div class="between"><h2>面部采集　·　'+label(p)+'</h2>'+btn('取消采集','userBack')+'</div><div class="steps" id="steps"></div><div class="workbench captureGrid"><div class="captureFrame"><video autoplay playsinline muted id="captureVideo"></video><canvas id="captureMarks"></canvas><span id="captureState">等待开启摄像头</span></div><div class="stack"><span class="chip">请停车后操作 · 仅限本人</span><h2 id="prompt"></h2><p id="guide"></p><progress id="progress" value="0" max="10"></progress><div id="readings" class="metrics"></div><small>每个动作需连续稳定约 1 秒。请确保光线充足，镜头中只有一人。采集结果仅保存在本机。</small><p class="answer">请档案所属驾驶员本人独自面对镜头，其他驾驶员请离开画面。点击开始即同时录入本机身份模板与校准参数；不保存录入照片、不外传，可取消或单独删除模板。</p><p id="calibrationIdentityState" class="muted" aria-live="polite">等待本人开始。已有模板在完整采集并保存前不会改变。</p><p class="notice" id="captureError"></p><button class="primary" id="enable">开始采集（身份识别与个人校准）</button></div></div></section>')
  const v=id('captureVideo'),ctx=id('captureMarks').getContext('2d'),enable=id('enable')
  cleanup=()=>{attempt++;identityControl?.abort();identityPending=false;clearInterval(interval);framesSeen?.close();media?.getTracks().forEach(t=>t.stop());v.srcObject=null;sound?.close();sound=null}
  function guide(){
   html('steps',steps.map(([name],i)=>'<div class="'+(i===step?'now':i<step?'done':'')+'">'+(i<step?'✓':i+1)+'　'+name+'</div>').join(''))
   html('prompt',steps[step]?.[0]||'采集完成');html('guide',steps[step]?.[1]||'请保存个人参考值，或重新采集。')
  }
  guide()
  function rejectCapture(reason){
   cleanup();enable.disabled=false;enable.hidden=false;enable.textContent='重新开始采集';enable.onclick=startCapture
   html('captureState','采集已暂停 · 摄像头已关闭')
   const detail=reason==='duplicate'?'当前人脸已与另一驾驶员档案匹配。请让 '+label(p)+' 本人独自面对镜头，不可用同一张脸录入多个档案。':reason==='multiple'?'检测到多人。本次采集未通过，请只保留 '+label(p)+' 本人。':'采集身份不一致或未能可靠验证，请由 '+label(p)+' 本人重新采集。'
   html('calibrationIdentityState',detail+(template(p)?' 原身份与校准参数保持不变。':' 未保存身份或校准。'))
  }
  function fail(e){
   cleanup();enable.disabled=false;enable.hidden=false;enable.textContent='重新开始采集';enable.onclick=startCapture
   let message='摄像头不可用，请检查设备后重试。'
   if(e.name==='NotAllowedError')message='摄像头权限未开启，请在浏览器中允许访问。'
   if(e.name==='FaceModelError')message='人脸模型加载失败，请检查本地face.task和wasm文件后重试。'
   html('captureState','采集已暂停');html('captureError',message)
  }
  async function startCapture(){
   if(token!==epoch||current()?.id!==captureId||busy())return notice('当前驾驶员已变化，请重新选择档案后采集。')
   enable.disabled=true;html('captureError','');html('captureState','正在准备摄像头与模型…')


   const acquisition=++attempt
   identityControl=new AbortController()
   identityRun=calibrationIdentity(true,freshProfiles(),captureId)
   identityPending=false;lastIdentityAt=-Infinity;step=0;frames=[];answers=[];guide()
   html('calibrationIdentityState','身份将在自然睁眼与正视阶段自动并行采集。')
   try{
    if(window.AudioContext)sound=new AudioContext()
    const input=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
    if(token!==epoch||acquisition!==attempt){input.getTracks().forEach(t=>t.stop());return}
    media=input;v.srcObject=input
    await Promise.all([v.play(),loadFace(false).catch(()=>{throw new DOMException('人脸模型不可用','FaceModelError')})])
    if(token!==epoch||acquisition!==attempt)return
    enable.hidden=true
    let lastFrame=performance.now(),stageAt=lastFrame;frames=[];framesSeen=videoFrames(v)
    interval=setInterval(()=>{
     try{
      if(input.getVideoTracks()[0].readyState==='ended')throw Error()
      const now=performance.now()
       if(now-lastFrame>maxFrameGap){frames=[];id('progress').value=0;html('captureState','等待摄像头恢复画面')}
       if(!framesSeen.next())return
       lastFrame=now
       const stage=step
       const sample=identityRun.canSample(stage)&&!identityPending&&now-lastIdentityAt>=180?captureFrame(v):null
       const m=camera(sample||v,ctx,true,false)
       identityRun.observe(m)
      const ok=m.valid&&m.faceCount===1&&m.ear>0&&m.ear<1&&m.mar>=0&&m.mar<2&&[m.ear,m.mar,m.pitch,m.yaw,m.roll].every(Number.isFinite)&&steps[step][2](m,answers)
      html('captureState',m.faceCount>1?'校准时请仅保留一人':!m.valid?'请将人脸置于画面中央':ok?'正在采集，请保持':'请按提示调整动作')
      html('readings',m.valid?'<div>EAR　'+m.ear.toFixed(3)+'</div><div>MAR　'+m.mar.toFixed(3)+'</div><div>偏航　'+m.yaw.toFixed(1)+'°</div><div>俯仰　'+m.pitch.toFixed(1)+'°</div>':'')
      if(sample&&ok&&Math.abs(m.yaw)<17&&Math.abs(m.pitch)<18&&Math.abs(m.roll)<12){
       identityRun.noteSample();identityPending=true;lastIdentityAt=now
       inspectFrame(sample,identityControl.signal).then(obs=>{
        if(token!==epoch||acquisition!==attempt)return
        identityRun.accept(stage,obs,m);if(identityRun.compromised){rejectCapture(identityRun.reason);return}
        html('calibrationIdentityState',identityRun.compromised?'采集中身份连续性中断，请重新完成本次统一采集。':'身份已采集 '+identityRun.count+' 个质量合格的正脸样本，待两阶段一致性验证。')
       }).catch(()=>{}).finally(()=>{if(token===epoch&&acquisition===attempt)identityPending=false})
      }
      if(identityRun.compromised){rejectCapture(identityRun.reason);return}
      if(ok){frames.push(m);if(frames.length>10)frames.shift()}else frames=[]
      id('progress').value=frames.length
      if(frames.length<10)return
      // Keep the same frontal step briefly if the identity model is still warming up.
      if((stage===0||stage===3)&&!identityRun.compromised&&identityRun.stageCount(stage)<(stage===0?2:1)&&now-stageAt<4500)return
      answers.push(reference(frames));frames=[];step++;stageAt=now;guide()
      if(sound){const tone=sound.createOscillator(),gain=sound.createGain();gain.gain.value=.06;tone.connect(gain).connect(sound.destination);tone.start();tone.stop(sound.currentTime+.14)}
      if(step<steps.length){id('progress').value=0;return}
      const acquiredIdentity=identityRun.result()
      cleanup();html('captureState','五项采集完成 · 摄像头已关闭')
      enable.hidden=false;enable.disabled=false
      if(!acquiredIdentity){
       html('calibrationIdentityState',template(p)?'本轮身份未通过，原身份与校准参数保持不变；请在本页重新采集。':'本轮身份未通过，未保存校准或身份；请在本页重新采集。')
       enable.textContent='重新开始采集';enable.onclick=startCapture;return
      }
      html('calibrationIdentityState','身份与五项校准均通过，保存后即可自动验证身份并启动监控。')
      const ref=calibrate(answers)
      enable.textContent='保存采集结果'
            enable.onclick=()=>{
       if(token!==epoch||current()?.id!==captureId||busy())return notice('当前驾驶员已变化，请重新选择档案后采集。')
       const latest=freshProfiles(),target=latest.find(x=>x.id===captureId)
       if(!target||localStorage.getItem(activeKey)!==captureId)return notice('档案已变化，请重新选择。')
       if(conflictingIdentity(acquiredIdentity.vector,latest,captureId)){rejectCapture('duplicate');return}
       const next={...target,ref,identity:acquiredIdentity}
       if(save(latest.map(x=>x.id===captureId?next:x))){select(next);manage()}
      }
     }catch(e){fail(e)}
    },110)
   }catch(e){if(token===epoch)fail(e)}
  }
  enable.onclick=startCapture
 }
 function identityDialog(){
  if(busy()||cleanup)return
  const selected=current()
  if(!selected){modal('驾驶员身份锁定','<p>请先在驾驶员管理中点击本人档案，设置当前驾驶员。</p>'+btn('驾驶员管理','userIdentityManage','primary'));return}
  if(duplicateIdentity(selected,freshProfiles())){modal('驾驶员身份锁定','<p>当前驾驶员身份与另一档案冲突。请本人重新采集，原档案和历史报告保留。</p>'+btn('驾驶员管理','userIdentityManage','primary'));return}
  if(!template(selected)){modal('驾驶员身份锁定','<p>当前驾驶员 '+label(selected)+' 尚未录入身份。请先在驾驶员管理中完成统一的身份与五步校准采集。</p>'+btn('驾驶员管理','userIdentityManage','primary'));return}
  const token=++epoch
  modal('正在自动验证驾驶员','<p>仅在停车时由本人操作。当前驾驶员：'+label(selected)+'。稳定匹配后自动启动监控，不切换其他档案；关闭可取消。</p><video id="identityVideo" autoplay playsinline muted style="width:100%;max-height:240px"></video><div id="identityState" role="status" aria-live="polite" data-state="pending">正在开启本机摄像头…</div><button id="identityRetry" hidden class="primary">重新验证摄像头</button>')
  const v=id('identityVideo'),retry=id('identityRetry'),dialog=document.querySelector('dialog')
  const controller=new AbortController(),stable=stableIdentity()
  let input,frames,timer,latestAt=0,confirmedSince=0,preload=null
  const stillCurrent=()=>dialog.open&&epoch===token&&!controller.signal.aborted&&current()?.id===selected.id&&!busy()
  function showState(kind,text){const state=id('identityState');if(!state)return;state.dataset.state=kind;html('identityState',text)}
  function stopInput(){clearTimeout(timer);frames?.close();frames=null;input?.getTracks().forEach(t=>t.stop());input=null;v.srcObject=null;stable.reset();confirmedSince=0}
  function end(){controller.abort();stopInput();preload?.close();preload=null;dialog.removeEventListener('close',closed)}
  function closed(){if(!dialog.open&&epoch===token)exit()}
  function cameraError(){if(!stillCurrent())return;stopInput();retry.hidden=false;retry.disabled=false;showState('error','摄像头不可用，监控未启动。可重试或关闭。')}
  cleanup=end;dialog.addEventListener('close',closed)
  async function openCamera(){
   if(!stillCurrent())return
   retry.hidden=true;retry.disabled=true;showState('pending','正在开启本机摄像头…')
   try{
    const media=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
    if(!stillCurrent()){media.getTracks().forEach(t=>t.stop());return}
    input=media;v.srcObject=media;await v.play()
    if(!stillCurrent())return
    frames=videoFrames(v)
    showState('pending','正在验证当前驾驶员，请保持正脸。')
    async function tick(){
     if(!stillCurrent())return
     if(input?.getVideoTracks()[0]?.readyState!=='live'){cameraError();return}
     try{
      const now=Date.now()
      if(!frames.next()){if(now-latestAt>1000){stable.reset();confirmedSince=0;showState('pending','等待新画面，监控未启动。')};return}
      const obs=await inspectFrame(captureFrame(v),controller.signal)
      if(!stillCurrent())return
      if(latestAt&&now-latestAt>1000){stable.reset();confirmedSince=0;showState('pending','正在重新核对当前驾驶员…')}
      latestAt=now
      if(Date.now()-now>1000){stable.reset();confirmedSince=0;showState('pending','身份画面已过期，正在重新验证。');return}
      const liveProfiles=JSON.parse(localStorage.getItem(key)||'[]')
      const match=verificationStatus(obs,liveProfiles)
      const matched=match?.id===selected.id?selected.id:null
      const matchedId=stable.update(matched,now)
      if(matchedId===selected.id){
       // Success must remain visible for two seconds of continuously fresh, stable matches.
       // A stale, missing or different face resets the timer and never transfers the stream.
       if(!confirmedSince){confirmedSince=Date.now();preload??=prepareMonitoring()}
       showState('success','<span class="identityCheck" aria-hidden="true">✓</span><div><strong>匹配成功</strong><b>'+label(selected)+'</b><small>正在持续验证，约 2 秒后自动启动监控</small></div>')
       if(Date.now()-confirmedSince>=2000&&Date.now()-latestAt<=1000&&stillCurrent()){
        const approvedStream=input,warm=preload;input=null;preload=null
        exit();close();begin(matchedId,approvedStream,warm)
        return
       }
      }else{
       confirmedSince=0
       const other=match&&liveProfiles.find(x=>x.id===match.id)
       showState(matched?'pending':'error',matched?'已识别当前驾驶员，正在确认连续稳定画面…':match.kind==='multiple'?'检测到多人，身份无法唯一确认，监控未启动。请当前驾驶员本人单独面对镜头。':other?'未匹配当前驾驶员；已匹配其他驾驶员：'+label(other)+'。监控未启动，不自动切换。':match.kind==='ambiguous'?'身份匹配不明确（可能存在重复或相似档案），监控未启动。':match.kind==='unknown'?'未识别司机，监控未启动。':'未检测到人脸，监控未启动。')
      }
     }catch{stable.reset();confirmedSince=0;if(stillCurrent())showState('error','身份验证暂不可用，监控未启动。正在重试。')}
     finally{if(stillCurrent())timer=setTimeout(tick,230)}
    }
    tick()
   }catch{cameraError()}
  }
  retry.onclick=openCamera
  openCamera()
 }
 function confirm(start){
  if(busy()||cleanup)return
  if(start)return identityDialog()
  if(!profiles.length){
   modal('确认驾驶员身份','<p>暂无驾驶员档案。请先新建用户，再手动确认本次驾驶员。</p>'+btn('新建用户','userFirst','primary'))
   return
  }
  modal('确认驾驶员身份','<p>人脸关键点无法可靠验证身份，请手动选择本人档案。</p><select id="chooseDriver" aria-label="本次驾驶员"><option value="">请选择驾驶员</option>'+profiles.map(p=>'<option value="'+p.id+'">'+label(p)+'</option>').join('')+'</select><div id="choice" class="answer">确认后加载个人校准参数与独立驾驶记录。</div><button id="confirmDriver" disabled class="primary">'+(start?'确认并启动监控':'确认切换')+'</button>')
  const picker=id('chooseDriver')
  picker.onchange=()=>{
   const p=profiles.find(x=>x.id===picker.value)
   id('confirmDriver').disabled=!p
   html('choice',p?label(p)+'　·　'+status(p)+'<br>'+(!p.ref?'尚未校准，将使用默认参数。':'将应用个人眼部、嘴部与头姿基准。'):'请选择本人档案。')
   id('confirmDriver').onclick=()=>{if(!p||busy())return;close();select(p)}
  }
  picker.value=current()?.id||'';picker.onchange()
 }
 function action(k){
  if(!k.startsWith('user'))return
  const p=profiles.find(x=>x.id===focus)
  if(k==='userBack')return manage()
  if(busy())return notice('监控期间不能修改驾驶员，请先停止监控。')
  if(k==='userFirst'){close();location.hash='drivers';edit();return}
  if(k==='userIdentityManage'){close();if(location.hash==='#drivers')manage();else location.hash='drivers';return}

  if(k==='userIdentityRemove'&&p){
   modal('删除身份模板','<p>只删除身份模板，保留原有校准和报告。</p><button id="deleteIdentity" class="stop">确认删除身份模板</button>')
   id('deleteIdentity').onclick=()=>{const next={...p};delete next.identity;if(save(profiles.map(x=>x.id===p.id?next:x))){close();if(current()?.id===p.id)select(next);manage()}}
   return
  }
  if(k==='userAdd')edit()
  if(k==='userEdit')edit(p)
  if(k.startsWith('userView')){const chosen=profiles.find(x=>x.id===k.slice(8));if(chosen)select(chosen);return}
  if(k==='userSelect'&&p){if(current()?.id!==p.id)select(p);viewReports(p.id)}
  if(k==='userCapture')capture(p)
  if(k==='userDelete'||k==='userClear'){
   const remove=k==='userDelete'
   modal(remove?'删除驾驶员档案':'清除个人校准参数','<p>'+label(p)+'<br>'+(remove?'此操作将删除本机档案、校准值及其所有驾驶报告，无法撤销。':'将恢复默认参考值，保留历史报告。')+'</p><button id="removeProfile" class="stop">确认删除</button>')
   id('removeProfile').onclick=async()=>{
    const next={...p,ref:null}
    if(remove&&!await removeData(p.id))return html('content','删除失败，请检查本机存储。')
    if(!save(remove?profiles.filter(x=>x!==p):profiles.map(x=>x===p?next:x)))return
    close();if(current()?.id===p.id)select(remove?null:next);manage()
   }
  }
 }
 return {manage,confirm,exit,action,active:()=>{try{const id=localStorage.getItem(activeKey);return profiles.find(p=>p.id===id)||null}catch{return null}},identityProfiles:()=>{try{return JSON.parse(localStorage.getItem(key)||'[]')}catch{return []}},list:()=>profiles.map(({id,name,code})=>({id,name,code}))}
}
