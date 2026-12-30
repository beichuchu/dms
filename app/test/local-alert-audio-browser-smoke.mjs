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
 await call('Page.navigate',{url:base+'/dms-fusion/#live'})
 await waitFor(()=>evaluate("typeof document.querySelector('#start')?.onclick==='function'"))
 await evaluate(`(async()=>{const {createAlertSound,voicePlaybackGain}=await import('./alert-sound.js');window.started=[];window.stopped=[];window.urls=[];window.voiceGain=voicePlaybackGain;const context=new AudioContext();const original=context.createBufferSource.bind(context);context.createBufferSource=()=>{const s=original(),start=s.start.bind(s),stop=s.stop.bind(s);s.start=(...args)=>{window.started.push({duration:s.buffer.duration,channels:s.buffer.numberOfChannels,gain:window.voiceGain(s.buffer),peak:s.buffer.getChannelData(0).reduce((m,x)=>Math.max(m,Math.abs(x)),0),when:args[0],now:context.currentTime});return start(...args)};s.stop=(...args)=>{window.stopped.push(true);return stop(...args)};return s};window.a=createAlertSound({audio:()=>context,fetchAsset:(url,options)=>{window.urls.push(url.href);return fetch(url,options)}});window.event={name:'持续闭眼',alert:true,severity:'预警'};await window.a.enable();return window.a.notify([window.event])})()`)
 await waitFor(()=>evaluate("window.started.length===1"))
 const normal=await evaluate("window.started[0]");assert.ok(normal.duration>1&&normal.channels===1);assert.ok(normal.gain>.95&&normal.peak*normal.gain<=.941)
 assert.match(await evaluate("window.urls[0]"),/alerts-kokoro\/closed-eyes-normal\.wav$/)
 assert.deepEqual(await evaluate("window.a.notify([window.event])"),{heard:false,spoken:false})
 await evaluate("window.event.severity='高风险';window.a.notify([window.event])")
 await waitFor(()=>evaluate("window.started.length===2"))
 const high=await evaluate("window.started[1]");assert.ok(high.duration>1&&high.channels===1);assert.ok(high.peak*high.gain<=.941)
 assert.match(await evaluate("window.urls[1]"),/alerts-kokoro\/closed-eyes-high\.wav$/)
 assert.ok(await evaluate("window.stopped.length>=1"))
 await evaluate("window.a.disable()");assert.equal(await evaluate("window.a.enabled"),false)
 assert.ok(await evaluate("window.stopped.length>=2"))
 console.log('PASS: actual muted Chromium loaded, decoded and started local Mandarin WAV; normal '+normal.duration.toFixed(2)+'s, high '+high.duration.toFixed(2)+'s; decoded peaks capped, speech gains '+normal.gain.toFixed(2)+' / '+high.gain.toFixed(2)+'; duplicate suppressed, escalation/cancel stopped source.')
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}