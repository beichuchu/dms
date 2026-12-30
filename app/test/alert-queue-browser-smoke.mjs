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
 await evaluate(`(async()=>{const {createAlertSound}=await import('./alert-sound.js');window.a=createAlertSound();await a.enable();window.e={turn:{name:'持续转头',alert:true,severity:'预警'},gaze:{name:'视线离开',alert:true,severity:'高风险'},eyes:{name:'持续闭眼',alert:true,severity:'预警'},identity:{name:'驾驶员身份未确认',alert:true,severity:'预警',scope:'session-quality',detector:'监测质量'}};a.reconcile([e.turn]);return a.notify([e.turn])})()`)
 await waitFor(()=>evaluate("audioLogs.length===1"));await delay(750)
 await evaluate("a.reconcile([e.turn,e.gaze,e.eyes,e.identity]);a.notify([e.eyes,e.identity,e.gaze])")
 await delay(350);assert.equal(await evaluate("audioLogs.length"),1)
 assert.equal(await evaluate("audioLogs[0].stopAt??null"),null)
 // Temporary loss/recovery removes stale pending eyes while audible turn continues.
 await evaluate("a.reconcile([e.gaze,e.identity])")
 await waitFor(()=>evaluate("audioLogs[0].endedAt>0&&audioLogs.length===2"))
 const one=await evaluate("audioLogs[0]"),two=await evaluate("audioLogs[1]")
 assert.equal(one.stopAt,undefined);assert.ok(one.endedAt>=one.startAt+one.duration-.15);assert.ok(two.startAt>=one.endedAt-.05)
 assert.match(await evaluate("urls[1]"),/gaze-away-high\.wav$/)
 await waitFor(()=>evaluate("audioLogs[1].endedAt>0&&audioLogs.length===3"))
 const three=await evaluate("audioLogs[2]"),secondEnded=await evaluate("audioLogs[1]")
 assert.equal(secondEnded.stopAt,undefined);assert.ok(secondEnded.endedAt>=secondEnded.startAt+secondEnded.duration-.15)
 assert.match(await evaluate("urls[2]"),/identity-check-normal\.wav$/)
 await waitFor(()=>evaluate("audioLogs[2].endedAt>0"));assert.equal(await evaluate("audioLogs.length"),3)
 assert.ok(await evaluate("!urls.some(x=>x.includes('closed-eyes'))"))
 // Mute an audible new event immediately; explicit stop always cancels.
 await evaluate("window.newEvent={name:'手机使用',alert:true,severity:'高风险'};a.reconcile([newEvent]);a.notify([newEvent])")
 await waitFor(()=>evaluate("audioLogs.length===4"));await delay(800);await evaluate("a.disable()")
 assert.ok(await evaluate("audioLogs[3].stopAt>=audioLogs[3].startAt"))
 assert.equal(await evaluate("camRequests"),0)
 console.log('Serialized real WAVs:',JSON.stringify(await evaluate("audioLogs.map(x=>({duration:x.duration,natural:x.endedAt>=x.startAt+x.duration-.15&&!x.stopAt,stopAt:x.stopAt??null}))")),JSON.stringify(await evaluate("urls.map(x=>x.split('/').at(-1))")))
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}