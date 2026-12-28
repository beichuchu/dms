import {camera,loadFace,videoFrames,maxFrameGap} from './engine.js'
const key='fleetwise.drivers.v1'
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
export function driverUI({id,html,esc,btn,modal,notice,activate,current,busy,removeData,begin,viewReports}){
 let profiles=JSON.parse(localStorage.getItem(key)||'[]'),focus,cleanup,epoch=0
 const close=()=>document.querySelector('dialog').close()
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
  focus=p?.id;activate(p)
 }
 function manage(){
  exit()
  const p=profiles.find(x=>x.id===focus)||current()||profiles[0]
  const lock=busy()?' disabled':''
  const action=(text,k,cls='')=>btn(text,k,cls).replace('<button','<button'+lock)
  const top='<div class="between"><h2>本机档案　'+profiles.length+'</h2>'+action('＋ 新建用户','userAdd','primary')+'</div>'
  const privacy='<p class="muted">校准仅保存参考值。行程及告警关键帧保存在本机浏览器，导出的报告可能含驾驶员图像。系统不保存连续视频或人脸模板。</p>'
  if(!p){
   html('drivers','<section class="panel stack driverEmpty"><svg viewBox="0 0 120 100" fill="none" stroke="currentColor" stroke-width="3"><rect x="9" y="12" width="102" height="76" rx="14" fill="#e7efff"/><circle cx="45" cy="41" r="12" fill="white"/><path d="M24 71q21-31 42 0M75 40h21M85 30v20M77 65h16"/></svg><h2>建立第一份驾驶员档案</h2><p>完成五步面部采集，为每位驾驶员设置独立的监测参考值。</p>'+action('＋ 新建用户','userAdd','primary')+privacy+'</section>')
   return
  }
  focus=p.id
  const r=p.ref
  const ref=r?'<div class="metrics">'+Object.entries({'睁眼 / 闭眼 EAR':r.open+' / '+r.closed,'闭合 / 张嘴 MAR':r.rest+' / '+r.mouth,'正视俯仰 / 偏航 / 侧倾':[r.pitch,r.yaw,r.roll].map(v=>v.toFixed(1)+'°').join(' / '),'转头幅度':r.turn.toFixed(1)+'°'}).map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div><small>上次校准　'+new Date(r.at).toLocaleString('zh-CN')+'</small>':'<p class="answer">还未采集个人参考值。本机监控将使用默认参数。</p>'
  html('drivers','<div class="driverGrid"><section class="panel stack">'+top+profiles.map(x=>'<button class="profile '+(x.id===focus?'active':'')+'" data-action="userView'+x.id+'">'+portrait(x)+'<span><b>'+esc(x.name)+'</b><small>'+esc(x.code)+' · '+status(x)+(x.id===current()?.id?' · 当前':'')+'</small></span></button>').join('')+'</section><section class="panel stack driverInfo"><div class="between"><div class="row">'+portrait(p)+'<div><h2>'+esc(p.name)+'</h2><small>驾驶员编号　'+esc(p.code)+'</small></div></div>'+action('编辑档案','userEdit')+'</div><div class="between"><h3>个人校准参数</h3><span class="chip '+(r?'safe':'warn')+'">'+status(p)+'</span></div>'+ref+'<div class="row">'+action(r?'重新校准':'开始校准','userCapture','primary')+action('查看个人报告','userSelect')+(r?action('清除校准数据','userClear','stop'):'')+'</div>'+privacy+'<div class="between"><small>删除档案会同时移除该用户的本地报告。</small>'+action('删除档案','userDelete','stop')+'</div></section></div>')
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
  exit();const token=epoch
  id('start').hidden=id('source').hidden=id('identity').disabled=true
  let step=0,frames=[],answers=[],media,interval,sound,framesSeen
  html('drivers','<section class="panel stack"><div class="between"><h2>面部采集　·　'+label(p)+'</h2>'+btn('稍后校准','userBack')+'</div><div class="steps" id="steps"></div><div class="workbench captureGrid"><div class="captureFrame"><video autoplay playsinline muted id="captureVideo"></video><canvas id="captureMarks"></canvas><span id="captureState">等待开启摄像头</span></div><div class="stack"><span class="chip">请停车后操作 · 仅限本人</span><h2 id="prompt"></h2><p id="guide"></p><progress id="progress" value="0" max="10"></progress><div id="readings" class="metrics"></div><small>每个动作需连续稳定约 1 秒。请确保光线充足，镜头中只有一人。采集结果仅保存在本机。</small><p class="notice" id="captureError"></p><button class="primary" id="enable">允许摄像头并开始采集</button></div></div></section>')
  const v=id('captureVideo'),ctx=id('captureMarks').getContext('2d'),enable=id('enable')
  cleanup=()=>{clearInterval(interval);framesSeen?.close();media?.getTracks().forEach(t=>t.stop());v.srcObject=null;sound?.close();sound=null}
  function guide(){
   html('steps',steps.map(([name],i)=>'<div class="'+(i===step?'now':i<step?'done':'')+'">'+(i<step?'✓':i+1)+'　'+name+'</div>').join(''))
   html('prompt',steps[step]?.[0]||'采集完成');html('guide',steps[step]?.[1]||'请保存个人参考值，或重新采集。')
  }
  guide()
  function fail(e){
   cleanup();enable.disabled=false;enable.hidden=false;enable.textContent='重试摄像头'
   let message='摄像头不可用，请检查设备后重试。'
   if(e.name==='NotAllowedError')message='摄像头权限未开启，请在浏览器中允许访问。'
   if(e.name==='FaceModelError')message='人脸模型加载失败，请检查本地face.task和wasm文件后重试。'
   html('captureState','采集已暂停');html('captureError',message)
  }
  enable.onclick=async()=>{
   enable.disabled=true;html('captureError','');html('captureState','正在准备摄像头与模型…')
   try{
    if(window.AudioContext)sound=new AudioContext()
    const input=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
    if(token!==epoch){input.getTracks().forEach(t=>t.stop());return}
    media=input;v.srcObject=input
    await Promise.all([v.play(),loadFace(false).catch(()=>{throw new DOMException('人脸模型不可用','FaceModelError')})])
    if(token!==epoch)return
    enable.hidden=true
    let lastFrame=performance.now();frames=[];framesSeen=videoFrames(v)
    interval=setInterval(()=>{
     try{
      if(input.getVideoTracks()[0].readyState==='ended')throw Error()
      const now=performance.now()
       if(now-lastFrame>maxFrameGap){frames=[];id('progress').value=0;html('captureState','等待摄像头恢复画面')}
       if(!framesSeen.next())return
       lastFrame=now
       const m=camera(v,ctx,true,false)
      const ok=m.valid&&m.faceCount===1&&m.ear>0&&m.ear<1&&m.mar>=0&&m.mar<2&&[m.ear,m.mar,m.pitch,m.yaw,m.roll].every(Number.isFinite)&&steps[step][2](m,answers)
      html('captureState',m.faceCount>1?'校准时请仅保留一人':!m.valid?'请将人脸置于画面中央':ok?'正在采集，请保持':'请按提示调整动作')
      html('readings',m.valid?'<div>EAR　'+m.ear.toFixed(3)+'</div><div>MAR　'+m.mar.toFixed(3)+'</div><div>偏航　'+m.yaw.toFixed(1)+'°</div><div>俯仰　'+m.pitch.toFixed(1)+'°</div>':'')
      if(ok)frames.push(m);else frames=[]
      id('progress').value=frames.length
      if(frames.length<10)return
      answers.push(reference(frames));frames=[];step++;guide()
      if(sound){const tone=sound.createOscillator(),gain=sound.createGain();gain.gain.value=.06;tone.connect(gain).connect(sound.destination);tone.start();tone.stop(sound.currentTime+.14)}
      if(step<steps.length){id('progress').value=0;return}
      cleanup();html('captureState','五项采集完成 · 摄像头已关闭')
      const next={...p,ref:calibrate(answers)}
      enable.hidden=false;enable.disabled=false;enable.textContent='保存校准参数'
      enable.onclick=()=>{if(save(profiles.map(x=>x.id===p.id?next:x))){select(next);manage()}}
      enable.insertAdjacentHTML('afterend',btn('重新采集','userCapture'))
     }catch(e){fail(e)}
    },110)
   }catch(e){if(token===epoch)fail(e)}
  }
 }
 function confirm(start){
  if(busy()||cleanup)return
  if(!profiles.length){
   modal('确认驾驶员身份','<p>暂无驾驶员档案。请先新建用户，再手动确认本次驾驶员。</p>'+btn('新建用户','userFirst','primary'))
   return
  }
  modal('确认驾驶员身份','<p>人脸关键点无法可靠验证身份，请手动选择本人档案。</p><select id="chooseDriver" aria-label="本次驾驶员"><option value="">请选择驾驶员</option>'+profiles.map(p=>'<option value="'+p.id+'">'+label(p)+'</option>').join('')+'</select><div id="choice" class="answer">确认后加载个人校准参数与独立驾驶记录。</div><button id="confirmDriver" disabled class="primary">'+(start?'确认并启动监控':'确认切换')+'</button>')
  const picker=id('chooseDriver')
  picker.onchange=()=>{
   const p=profiles.find(x=>x.id===picker.value)
   id('confirmDriver').disabled=!p
   html('choice',p?label(p)+'　·　'+status(p)+'<br>'+(!p.ref?'尚未校准，将使用默认参数。':id('source').selectedIndex===1?'将应用个人眼部、嘴部与头姿基准。':'演示回放使用模拟数据，不应用个人参数。'):'请选择本人档案。')
   id('confirmDriver').onclick=()=>{if(!p||busy())return;close();select(p);if(start)begin()}
  }
 }
 function action(k){
  if(!k.startsWith('user'))return
  const p=profiles.find(x=>x.id===focus)
  if(k==='userBack')return manage()
  if(busy())return notice('监控期间不能修改驾驶员，请先停止监控。')
  if(k==='userFirst'){close();location.hash='drivers';edit();return}
  if(k==='userAdd')edit()
  if(k==='userEdit')edit(p)
  if(k.startsWith('userView')){focus=k.slice(8);manage()}
  if(k==='userSelect'&&p)viewReports(p.id)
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
 return {manage,confirm,exit,action,list:()=>profiles.map(({id,name,code})=>({id,name,code}))}
}
