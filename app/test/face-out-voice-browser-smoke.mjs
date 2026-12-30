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
 await call('Page.addScriptToEvaluateOnNewDocument',{source:`
 window.audioLogs=[];window.urls=[];window.camRequests=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{window.camRequests++;throw Error('no camera')}})
 const Native=window.AudioContext
 window.AudioContext=class extends Native{createBufferSource(){const b=super.createBufferSource(),start=b.start.bind(b),stop=b.stop.bind(b),log={};b.start=(at)=>{log.startAt=at;log.duration=b.buffer.duration;log.started=this.currentTime;log.state=this.state;window.audioLogs.push(log);return start(at)};b.stop=(...args)=>{log.stopAt=this.currentTime;return stop(...args)};b.addEventListener('ended',()=>{log.endedAt=this.currentTime});return b}}
 const oldFetch=window.fetch.bind(window);window.fetch=(url,opt)=>{if(String(url).includes('/alerts-kokoro/'))window.urls.push(String(url));return oldFetch(url,opt)}
 `})
 await call('Page.navigate',{url:base+'/dms-fusion/#live'})
 await waitFor(()=>evaluate("typeof document.querySelector('#start')?.onclick==='function'"))
 await evaluate(`(async()=>{const {createAlertSound}=await import('./alert-sound.js');window.a=createAlertSound();await a.enable();window.leave={name:'人脸不在摄像头范围内',alert:true,severity:'预警',detector:'监测质量',scope:'session-quality'};a.reconcile([leave]);a.notify([leave],{identityConfirmed:false})})()`)
 await waitFor(()=>evaluate("audioLogs.length===1"));assert.ok(Math.abs(await evaluate("audioLogs[0].duration")-2.375)<.05)
 await waitFor(()=>evaluate("audioLogs[0].endedAt>0"))
 await evaluate("leave.severity='高风险';a.reconcile([leave]);a.notify([leave],{identityConfirmed:false})")
 await waitFor(()=>evaluate("audioLogs.length===2"));assert.ok(Math.abs(await evaluate("audioLogs[1].duration")-3.134)<.05)
 await waitFor(()=>evaluate("audioLogs[1].endedAt>0"))
 const fallback=await evaluate(`(async()=>{const {alertAsset}=await import('./alert-sound.js');const ctx=new AudioContext();await ctx.resume();const out=[];for(const high of [false,true]){const url=alertAsset('人脸不在摄像头范围内',high,'alerts'),res=await fetch(url,{cache:'no-store'}),buffer=await ctx.decodeAudioData(await res.arrayBuffer());out.push({url:url.pathname,duration:buffer.duration,rate:buffer.sampleRate})};await ctx.close();return out})()`)
 assert.ok(fallback.every(x=>x.duration>1&&x.rate>0));assert.equal(await evaluate("camRequests"),0)
 console.log('Updated face-out local normal/high decoded and naturally finished:',JSON.stringify(await evaluate("audioLogs.map(x=>({duration:x.duration,endedAt:x.endedAt,stopAt:x.stopAt??null}))")), 'fallback both decode',JSON.stringify(fallback))
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}