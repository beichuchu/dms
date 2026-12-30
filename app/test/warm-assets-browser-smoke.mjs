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
 async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value}
 await call('Page.enable')
 await call('Page.addScriptToEvaluateOnNewDocument',{source:`window.camRequests=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{window.camRequests++;throw Error('camera forbidden')}})`})
 const navigationAt=Date.now()
 await call('Page.navigate',{url:base+'/dms-fusion/#live'})
 await waitFor(()=>evaluate("typeof document.querySelector('#start')?.onclick==='function'"))
 const firstPaint=Date.now()-navigationAt
 const result=await evaluate(`(async()=>{const mod=await import('./engine.js');const at=performance.now(),x=mod.warmFaceAssets(),y=mod.warmFaceAssets();await x;const elapsed=performance.now()-at,before=mod.faceDevice();const paths=performance.getEntriesByType('resource').map(e=>e.name);return {same:x===y,elapsed,before,faceFetch:paths.filter(p=>p.endsWith('/face.task')).length,binaryFetch:paths.filter(p=>p.endsWith('.wasm')).length,camRequests:window.camRequests}})()`)
 assert.equal(result.same,true);assert.equal(result.before,'加载中');assert.equal(result.faceFetch,1);assert.equal(result.binaryFetch,1);assert.equal(result.camRequests,0)
 // Explicit synthetic test action, not page load: instantiate actual CPU MediaPipe model, no camera.
 const later=await evaluate(`(async()=>{const mod=await import('./engine.js'),at=performance.now();await Promise.all([mod.loadFace(false),mod.loadFace(false)]);const cold=performance.now()-at,device=mod.faceDevice(),again=performance.now();await mod.loadFace(false);return {cold,device,warm:performance.now()-again,camRequests:window.camRequests,faceFetch:performance.getEntriesByType('resource').filter(e=>e.name.endsWith('/face.task')).length}})()`)
 assert.ok(['CPU','GPU'].includes(later.device));assert.equal(later.camRequests,0);assert.equal(later.faceFetch,1);assert.ok(later.warm<100)
 console.log('Actual isolated MediaPipe resources: first app UI '+firstPaint+'ms; asset wait '+result.elapsed.toFixed(0)+'ms, shared single wasm/face fetch, device uninitialized; explicit init '+later.cold.toFixed(0)+'ms '+later.device+', warm call '+later.warm.toFixed(1)+'ms, webcam calls 0.')
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}