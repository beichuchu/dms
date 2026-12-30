import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp} from 'node:fs/promises'
import path from 'node:path'
import {createServer} from 'node:net'
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function port(){const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const p=server.address().port;server.close();await once(server,'close');return p}
const p=await port(),cdpPort=await port(),base='http://127.0.0.1:'+p
const browserDir=await mkdtemp(path.resolve('cache','identity-browser-'))
const node=spawn(process.execPath,['server.mjs'],{cwd:'app',env:{...process.env,PORT:String(p),DMS_PORT:'65534',DMS_DEV_RELOAD:'0'},windowsHide:true,stdio:'ignore'})
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--mute-audio','--disable-gpu','--no-first-run','--disable-background-networking','--disable-sync','--disable-component-update','--disable-features=MediaRouter','--remote-debugging-port='+cdpPort,'--user-data-dir='+browserDir,'about:blank'],{windowsHide:true,stdio:'ignore'})
let ws
async function waitFor(fn,timeout=15000){const until=Date.now()+timeout;while(Date.now()<until){try{const v=await fn();if(v)return v}catch{}await delay(100)}throw Error('timed out')}
try {
 await waitFor(async()=> (await fetch(base+'/dms-fusion/')).ok)
 const target=await waitFor(async()=> (await(await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(t=>t.type==='page'))
 ws=new WebSocket(target.webSocketDebuggerUrl);await once(ws,'open')
 let next=0;const pending=new Map()
 ws.addEventListener('message',e=>{const v=JSON.parse(e.data);if(v.id&&pending.has(v.id)){const {resolve,reject}=pending.get(v.id);pending.delete(v.id);v.error?reject(v.error):resolve(v.result)}})
 function call(method,params={}){return new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})}
 async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value}
 async function click(selector){const pos=await evaluate(`(()=>{const e=document.querySelector('${selector}');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);await call('Input.dispatchMouseEvent',{type:'mousePressed',...pos,button:'left',clickCount:1});await call('Input.dispatchMouseEvent',{type:'mouseReleased',...pos,button:'left',clickCount:1})}
 await call('Page.enable')
 const {readFile}=await import('node:fs/promises')
 const realEngine=await readFile('app/dms-fusion/engine.js','utf8')
 const mockEngine=realEngine.replace("export function warmFaceAssets(){","export function warmFaceAssets(){if(window.__calTest){window.staticWarmCalls++;return Promise.resolve()}").replace("export async function loadFace(localPhone=true){","export async function loadFace(localPhone=true){if(window.__calTest){window.modelStarts.push(Date.now());await new Promise(r=>setTimeout(r,window.modelDelay));window.modelDone.push(Date.now());return;}")
 .replace("export function camera(video,ctx,show,localPhone=true,visibility=null,preferredFace=null){",`export function camera(video,ctx,show,localPhone=true,visibility=null,preferredFace=null){
 if(window.__calTest){window.mirrorStates.push(!!video.dmsMirrorPose);if(window.syntheticFaceBlocked)return {valid:false,faceCount:1,faceBlocked:true,presenceHint:true,issue:"人脸被遮挡"};if(window.landmarksMissing||window.noFace&&!window.weakPose)return {valid:false,faceCount:0};const prompt=document.querySelector('#prompt')?.textContent||'',isClose=prompt==='闭眼',isMouth=prompt==='张嘴',isTurn=prompt==='轻微转头';return {valid:true,faceCount:window.__multi?2:1,ear:window.closedEyes?.08:isClose?.15:.31,mar:isMouth?.55:.12,pitch:window.posePitch||0,yaw:isTurn?22:(window.poseYaw||0),roll:window.poseRoll||0,noseRatio:.35,gaze:'前方',iris:.5,irisLeft:window.irisL??.5,irisRight:window.irisR??.5,eyeLeft:window.eyeL??.31,eyeRight:window.eyeR??.31,eyeBlocked:!!window.eyeCover,region:{faceBox:{x:.5,y:.5,w:.26,h:.35},x:.5,left:.2,right:.8,identitySeparated:true,mouth:{x:.5,y:.6,size:.15}}}}
 `)
 assert.notEqual(mockEngine,realEngine)
 await call('Fetch.enable',{patterns:[{urlPattern:'*/dms-fusion/engine.js',requestStage:'Request'}]})
 ws.addEventListener('message',e=>{const v=JSON.parse(e.data);if(v.method==='Fetch.requestPaused')call('Fetch.fulfillRequest',{requestId:v.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/javascript; charset=utf-8'}],body:Buffer.from(mockEngine).toString('base64')})})
 await call('Page.addScriptToEvaluateOnNewDocument',{source:`
 localStorage.setItem('fleetwise.alert-sound.v1','off');window.__calTest=true;window.staticWarmCalls=0;window.modelStarts=[];window.modelDone=[];window.modelDelay=0;window.closedEyes=false;window.__multi=false;window.poseYaw=0;window.posePitch=0;window.poseRoll=0;window.mirrorStates=[];window.weakPose=false;window.landmarksMissing=false;window.badFace=true;window.unknownFace=false;window.identityMulti=false;window.noFace=false;window.sceneCover=false;window.slowIdentity=0;window.identityCalls=0;window.syntheticTracks=[];window.tones=[];
 const vector=n=>Array.from({length:128},(_,i)=>i===n?1:0);
 if(!localStorage.getItem('fleetwise.drivers.v1'))localStorage.setItem('fleetwise.drivers.v1',JSON.stringify([{id:'a',name:'合成司机甲',code:'A',ref:{open:.31,closed:.08,rest:.12,mouth:.55,turn:35,pitch:0,yaw:5,roll:0},identity:{model:'sface-2021dec-0ba9fbfa',vector:vector(0)}},{id:'b',name:'合成司机乙',code:'B',identity:{model:'sface-2021dec-0ba9fbfa',vector:vector(1)}}]));
 window.voiceStarts=[];window.voiceEnds=[];window.voiceStops=[];window.voiceUrls=[];window.audioContexts=[];
 const NativeAudio=window.AudioContext;
 window.AudioContext=class extends NativeAudio{constructor(...args){super(...args);window.audioContexts.push(this)}
 createOscillator(){const o=super.createOscillator(),start=o.start.bind(o);o.start=(...a)=>{window.tones.push(o.frequency.value);return start(...a)};return o}
 createBufferSource(){const o=super.createBufferSource(),start=o.start.bind(o),stop=o.stop.bind(o);o.start=(...a)=>{window.voiceStarts.push({duration:o.buffer.duration,state:this.state,at:Date.now()});o.addEventListener("ended",()=>window.voiceEnds.push(Date.now()),{once:true});return start(...a)};o.stop=(...a)=>{window.voiceStops.push(true);return stop(...a)};return o}}
 navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement('canvas');c.width=320;c.height=240;const ctx=c.getContext('2d');let n=0;const stream=c.captureStream(30);window.syntheticTracks.push(...stream.getTracks());const t=setInterval(()=>{n++;if(window.sceneCover){ctx.fillStyle='#000';ctx.fillRect(0,0,320,240)}else{for(let y=0;y<240;y+=12)for(let x=0;x<320;x+=12){ctx.fillStyle=((x/12+y/12+n%2)%2)?'#4582ac':'#bea778';ctx.fillRect(x,y,12,12)}}if(stream.getTracks().every(t=>t.readyState==='ended'))clearInterval(t)},34);return stream};
 const realFetch=window.fetch.bind(window);window.fetch=(url,opt)=>{
  const p=String(url);if(p.includes('/alerts-kokoro/'))window.voiceUrls.push(p);if(p==='/api/dms/identity'){window.identityCalls++;const response=new Response(JSON.stringify(window.noFace?{count:0,faces:[]}:window.identityMulti?{count:2,faces:[{vector:vector(0),box:{x:.3,y:.5,w:.26,h:.35}},{vector:vector(1),box:{x:.7,y:.5,w:.26,h:.35}}]}:{count:1,faces:[{vector:window.weakPose?vector(2).map((x,i)=>i===0?.30:x):vector(window.unknownFace?2:window.badFace?1:0),box:{x:.5,y:.5,w:.26,h:.35}}]}),{headers:{'content-type':'application/json'}});return new Promise(resolve=>setTimeout(()=>resolve(response),window.slowIdentity))}
  if(p.startsWith('/api/dms/yolo/'))return Promise.resolve(new Response(JSON.stringify({w:320,h:240,weights:'inc',boxes:[]}),{headers:{'content-type':'application/json'}}))
  return realFetch(url,opt)
 }
 `})
 await call('Page.navigate',{url:base+'/dms-fusion/#drivers'})
 await waitFor(()=>evaluate("!!document.querySelector('[data-action=userViewb]')"))
 await evaluate("document.querySelector('[data-action=userViewa]').click();location.hash='live';window.badFace=false;window.poseYaw=5")
 await waitFor(()=>evaluate("!document.querySelector('#live').hidden&&document.querySelector('#identity').textContent.includes('合成司机甲')"))
 await click('#start')
 await waitFor(()=>evaluate("document.body.dataset.monitoring==='true'"))
 await waitFor(()=>evaluate("document.querySelector('#track').textContent.includes('人脸跟踪中')"))
 // Actual application: alternate covered, no landmarks, momentary recovered pose and stale identity.
 await evaluate("window.poseYaw=-55;window.posePitch=-25;window.poseRoll=27")
 await delay(200)
 await evaluate("window.weakPose=true;window.slowIdentity=180;window.landmarksMissing=true;window.syntheticFaceBlocked=false")
 const start=Date.now(),prevStarts=await evaluate('window.voiceStarts.length'),prevEnds=await evaluate('window.voiceEnds.length')
 const set=async i=>{await evaluate(`window.syntheticFaceBlocked=${i%2===0};window.landmarksMissing=${i%2!==0};window.noFace=${i%4===3};window.slowIdentity=${i%5===4?700:180}`)}
 for(let i=0;i<5;i++){await set(i);await delay(150)}
 assert.ok(await evaluate("!document.querySelector('#risk').dataset.alert"),'premature mixed warning')
 for(let i=5;i<23;i++){await set(i);await delay(150)}
 await waitFor(()=>evaluate("document.querySelector('#risk').dataset.alert&&/侧脸观察受限|人脸被遮挡|驾驶员身份观察受限/.test(document.querySelector('#risk').textContent)"),5000)
 const first=await evaluate("document.querySelector('#risk').textContent"),elapsed=Date.now()-start
 assert.ok(elapsed>=2000,'mixed observation warning fired early')
 // Brief one-frame-like pose recovery must not clear pending/active episode.
 await evaluate("window.syntheticFaceBlocked=false;window.landmarksMissing=false;window.noFace=false");await delay(50);await evaluate("window.landmarksMissing=true")
 for(let i=23;i<45;i++){await set(i);await delay(150)}
 await waitFor(()=>evaluate(`window.voiceStarts.length>${prevStarts}&&window.voiceEnds.length>${prevEnds}`),10000)
 assert.ok(await evaluate("document.querySelector('#risk').dataset.alert"),'quality warning vanished despite continued invalid frames')
 const qualityCount=await evaluate("[...document.querySelectorAll('#feed .event b')].filter(e=>/侧脸观察受限|人脸被遮挡|驾驶员身份观察受限/.test(e.textContent)).length")
 assert.equal(qualityCount,1,'alternating labels generated duplicate quality history')
 assert.ok(await evaluate("![...document.querySelectorAll('#feed .event b')].some(e=>e.textContent==='持续转头'||e.textContent==='仰头')"))
 console.log('PASS mixed observation quality',elapsed,'ms',first,'one history episode, voices started/ended',await evaluate(`window.voiceStarts.length-${prevStarts}`),await evaluate(`window.voiceEnds.length-${prevEnds}`))
 await evaluate("window.syntheticFaceBlocked=false;window.landmarksMissing=false;window.noFace=false;window.weakPose=false;window.poseYaw=0;window.posePitch=0;window.poseRoll=0;window.slowIdentity=0")
 await waitFor(()=>evaluate("document.querySelector('#track').textContent.includes('人脸跟踪中')&&!document.querySelector('#risk').dataset.alert"))
 await evaluate("window.poseYaw=61;window.weakPose=true")
 await waitFor(()=>evaluate("document.querySelector('#risk').textContent.includes('持续转头')"))
 assert.ok(await evaluate("!document.querySelector('#risk').textContent.includes('侧脸观察受限')"))
 await evaluate("window.poseYaw=0;window.weakPose=false")
 await waitFor(()=>evaluate("document.querySelector('#track').textContent.includes('人脸跟踪中')&&!document.querySelector('#risk').dataset.alert"))
 console.log('PASS stable recovery and ordinary measured pose still detected, no new quality fallback.')
 await click('#start');await waitFor(()=>evaluate("document.body.dataset.monitoring!=='true'"))
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}