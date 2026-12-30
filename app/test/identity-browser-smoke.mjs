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
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--disable-sync','--disable-component-update','--disable-features=MediaRouter','--remote-debugging-port='+cdpPort,'--user-data-dir='+browserDir,'about:blank'],{windowsHide:true,stdio:'ignore'})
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
 await call('Page.addScriptToEvaluateOnNewDocument',{source:`
  const vec=Array.from({length:128},(_,i)=>i===0?1:0);
  localStorage.setItem('fleetwise.drivers.v1',JSON.stringify([{id:'synthetic',name:'合成测试司机',code:'TEST'}]));
  window.identityCalls=0;window.syntheticTracks=[];
  navigator.mediaDevices.getUserMedia=async()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=240;const ctx=canvas.getContext('2d');let counter=0;
    const stream=canvas.captureStream(15);window.syntheticTracks.push(...stream.getTracks());
    const timer=setInterval(()=>{counter++;ctx.fillStyle=counter%2?'#aaf':'#ddd';ctx.fillRect(0,0,320,240);if(stream.getTracks().every(t=>t.readyState==='ended'))clearInterval(timer)},67);return stream;
  };
  const original=window.fetch.bind(window);
  window.fetch=(url,opt)=>String(url)==='/api/dms/identity'?(window.identityCalls++,Promise.resolve(new Response(JSON.stringify({count:1,faces:[{vector:vec,box:{x:.5,y:.5,w:.26,h:.35}}]}),{headers:{'content-type':'application/json'}}))):original(url,opt);
 `})
 await call('Page.navigate',{url:base+'/dms-fusion/#live'})
 await waitFor(()=>evaluate("typeof document.querySelector('#start')?.onclick==='function'"))
 await evaluate("document.querySelector('#start').click()")
 assert.match(await evaluate("document.querySelector('#modalTitle').textContent"),/身份锁定/)
 assert.equal(await evaluate("window.identityCalls"),0)
 await evaluate("document.querySelector('[data-action=userIdentityManage]').click()")
 await waitFor(()=>evaluate("!!document.querySelector('[data-action=userCapture]')"))
 assert.equal(await evaluate("!!document.querySelector('[data-action=userIdentityEnroll]')"),false)
 await evaluate("document.querySelector('[data-action=userViewsynthetic]').click();document.querySelector('[data-action=userCapture]').click()")
 assert.equal(await evaluate("!!document.querySelector('#calibrationIdentityConsent')"),false)
 assert.match(await evaluate("document.querySelector('#enable').textContent"),/开始采集（身份识别与个人校准）/)
 assert.equal(await evaluate("window.syntheticTracks.length"),0)
 await evaluate("document.querySelector('[data-action=userBack]').click()")
 assert.equal(await evaluate("window.identityCalls"),0)
 assert.equal(await evaluate("!!JSON.parse(localStorage.getItem('fleetwise.drivers.v1'))[0].identity"),false)
 console.log('PASS: old profile without identity uses unified calibration entry; opening/canceling does not capture.')
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}