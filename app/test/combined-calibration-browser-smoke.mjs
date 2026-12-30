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
 await call('Page.enable')
 const {readFile}=await import('node:fs/promises')
 const realEngine=await readFile('app/dms-fusion/engine.js','utf8')
 const mockEngine=realEngine.replace("export async function loadFace(localPhone=true){","export async function loadFace(localPhone=true){if(window.__calTest)return;")
 .replace("export function camera(video,ctx,show,localPhone=true,visibility=null,preferredFace=null){",`export function camera(video,ctx,show,localPhone=true,visibility=null,preferredFace=null){
 if(window.__calTest){const prompt=document.querySelector('#prompt')?.textContent||'',isClose=prompt==='闭眼',isMouth=prompt==='张嘴',isTurn=prompt==='轻微转头';return {valid:true,faceCount:window.__multi?2:1,ear:isClose?.15:.31,mar:isMouth?.55:.12,pitch:0,yaw:isTurn?22:0,roll:0,noseRatio:.35,region:{faceBox:{x:.5,y:.5,w:.26,h:.35}}}}
 `)
 assert.notEqual(mockEngine,realEngine)
 await call('Fetch.enable',{patterns:[{urlPattern:'*/dms-fusion/engine.js',requestStage:'Request'}]})
 ws.addEventListener('message',e=>{const v=JSON.parse(e.data);if(v.method==='Fetch.requestPaused')call('Fetch.fulfillRequest',{requestId:v.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/javascript; charset=utf-8'}],body:Buffer.from(mockEngine).toString('base64')})})
 await call('Page.addScriptToEvaluateOnNewDocument',{source:`
  window.__calTest=true;window.identityCalls=0;window.syntheticTracks=[];window.__bad=false;window.__multi=false;window.faceIndex=0;
  const vec=()=>Array.from({length:128},(_,i)=>i===window.faceIndex?1:0);
  navigator.mediaDevices.getUserMedia=async()=>{
    const c=document.createElement('canvas');c.width=320;c.height=240;const ctx=c.getContext('2d');let n=0;
    const stream=c.captureStream(30);window.syntheticTracks.push(...stream.getTracks());
    const timer=setInterval(()=>{n++;ctx.fillStyle=n%2?'#aaf':'#ddd';ctx.fillRect(0,0,320,240);if(stream.getTracks().every(t=>t.readyState==='ended'))clearInterval(timer)},33);return stream;
  };
  const original=window.fetch.bind(window);
  window.fetch=(url,opt)=>String(url)==='/api/dms/identity'?(window.identityCalls++,Promise.resolve(new Response(JSON.stringify(window.__bad?{count:2,faces:[]}:{count:1,faces:[{vector:vec(),box:{x:.5,y:.5,w:.26,h:.35}}]}),{headers:{'content-type':'application/json'}}))):original(url,opt);
 `})
 await call('Page.navigate',{url:base+'/dms-fusion/#drivers'})
 await waitFor(()=>evaluate("!!document.querySelector('[data-action=userAdd]')"))
 await evaluate("document.querySelector('[data-action=userAdd]').click()")
 await evaluate("document.querySelector('#profileForm input[name=driver]').value='合成新驾驶员';document.querySelector('#profileForm').requestSubmit()")
 await waitFor(()=>evaluate("!!document.querySelector('#enable')"))
 assert.equal(await evaluate("!!document.querySelector('#calibrationIdentityConsent,[data-action=userIdentityEnroll]')"),false)
 assert.match(await evaluate("document.querySelector('#enable').textContent"),/开始采集（身份识别与个人校准）/)
 assert.match(await evaluate("document.querySelector('#drivers').textContent"),/不保存录入照片、不外传/)
 assert.equal(await evaluate("window.syntheticTracks.length"),0)
 assert.equal(await evaluate("window.identityCalls"),0)
 await evaluate("document.querySelector('#enable').click()")
 await waitFor(()=>evaluate("document.querySelector('#enable')?.textContent==='保存采集结果'"),22000)
 assert.ok(await evaluate("window.identityCalls>=3"))
 assert.equal(await evaluate("window.syntheticTracks.length"),1)
 const beforeSave=await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]")
 assert.ok(!beforeSave.ref&&!beforeSave.identity)
 await evaluate("document.querySelector('#enable').click()")
 const profile=await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]")
 assert.ok(profile.ref&&profile.identity&&profile.identity.vector.length===128)
 assert.ok(await evaluate("window.syntheticTracks.every(t=>t.readyState==='ended')"))
 assert.equal(await evaluate("!!document.querySelector('[data-action=userIdentityEnroll]')"),false)
 await evaluate("document.querySelector('[data-action=userAdd]').click();document.querySelector('#profileForm input[name=driver]').value='合成第二驾驶员';document.querySelector('#profileForm').requestSubmit()")
 await waitFor(()=>evaluate("document.querySelector('#drivers h2').textContent.includes('合成第二驾驶员')&&!!document.querySelector('#enable')"))
 const secondId=await evaluate("localStorage.getItem('fleetwise.active-driver.v1')")
 assert.notEqual(secondId,profile.id)
 await evaluate("document.querySelector('#enable').click()")
 await waitFor(()=>evaluate("document.querySelector('#enable')?.textContent==='重新开始采集'"))
 assert.match(await evaluate("document.querySelector('#calibrationIdentityState').textContent"),/已与另一驾驶员档案匹配/)
 assert.ok(await evaluate("window.syntheticTracks.every(t=>t.readyState==='ended')"))
 assert.ok(await evaluate("!JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[1].identity"))
 assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]"),profile)
 await evaluate("window.faceIndex=1;window.__multi=true;document.querySelector('#enable').click()")
 await waitFor(()=>evaluate("document.querySelector('#enable')?.textContent==='重新开始采集'&&!document.querySelector('#enable').disabled"))
 assert.match(await evaluate("document.querySelector('#calibrationIdentityState').textContent"),/检测到多人/)
 await evaluate("window.__multi=false;document.querySelector('#enable').click()")
 await waitFor(()=>evaluate("document.querySelector('#enable')?.textContent==='保存采集结果'"),22000)
 assert.ok(await evaluate("!JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[1].identity"))
 await evaluate("document.querySelector('#enable').click()")
 const second=await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[1]")
 assert.equal(second.id,secondId);assert.equal(second.identity.vector[1],1);assert.equal(second.identity.vector[0],0)
 assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]"),profile)
 await evaluate("window.faceIndex=0;document.querySelector('[data-action=userView"+profile.id+"]').click()")
 await evaluate("window.__bad=true;document.querySelector('[data-action=userCapture]').click();document.querySelector('#enable').click()")
 await waitFor(()=>evaluate("document.querySelector('#enable')?.textContent==='重新开始采集'"),22000)
 assert.match(await evaluate("document.querySelector('#calibrationIdentityState').textContent"),/原身份与校准参数保持不变/)
 assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]"),profile)
 assert.ok(await evaluate("window.syntheticTracks.every(t=>t.readyState==='ended')"))
 await evaluate("window.__bad=false;document.querySelector('#enable').click()")
 await waitFor(()=>evaluate("document.querySelector('#enable')?.textContent==='保存采集结果'"),22000)
 assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]"),profile)
 await evaluate("document.querySelector('#enable').click()")
 const updated=await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]")
 assert.ok(updated.identity.at>profile.identity.at&&updated.ref.at>profile.ref.at)
 await evaluate("document.querySelector('[data-action=userCapture]').click();document.querySelector('#enable').click()")
 await waitFor(()=>evaluate("window.syntheticTracks.at(-1).readyState==='live'"))
 await evaluate("document.querySelector('[data-action=userBack]').click()")
 await waitFor(()=>evaluate("window.syntheticTracks.every(t=>t.readyState==='ended')"))
 assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]"),updated)
 await evaluate("location.hash='live'");await waitFor(()=>evaluate("!document.querySelector('#live').hidden"))
 assert.deepEqual(await evaluate("[...document.querySelector('#source').options].map(o=>o.value)"),['本机摄像头'])
 await evaluate("document.querySelector('#start').click()")
 assert.match(await evaluate("document.querySelector('#modalTitle').textContent"),/自动验证驾驶员/)
 await evaluate("document.querySelector('#close').click()")
 for(const section of ['live','analysis','drivers','reports','agent']){
  await evaluate("location.hash="+JSON.stringify(section))
  await waitFor(()=>evaluate("!document.querySelector('#"+section+"').hidden"))
  assert.equal(await evaluate("!!document.querySelector('#description')"),false)
 }
 await evaluate("location.hash='drivers'");await waitFor(()=>evaluate("!!document.querySelector('[data-action=userIdentityRemove]')"))
 await evaluate("document.querySelector('[data-action=userIdentityRemove]').click();document.querySelector('#deleteIdentity').click()")
 const deleted=await evaluate("JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0]")
 assert.equal(!!deleted.identity,false);assert.deepEqual(deleted.ref,updated.ref)
 assert.equal(await evaluate("!!document.querySelector('[data-action=userIdentityEnroll]')"),false)
 assert.match(await evaluate("document.querySelector('[data-action=userCapture]').textContent"),/补录身份并重新校准/)
 console.log('PASS: single informed click and one saved calibration/identity result, duplicate face rejected before second profile save, multiple faces rejected, distinct second identity isolated, failed same-screen retry, old data retained until save, cancellation, independent identity deletion, no enrollment modal/checkbox.')
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}