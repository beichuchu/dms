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
 localStorage.setItem('fleetwise.drivers.v1',JSON.stringify([{id:'a',name:'合成司机甲',code:'A'}]));localStorage.setItem('fleetwise.active-driver.v1','a');
 window.camRequests=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{window.camRequests++;throw Error('no camera')}})
 `})
 await call('Page.navigate',{url:base+'/dms-fusion/#live'})
 await waitFor(()=>evaluate("document.querySelector('#identity')?.textContent.includes('合成司机甲')"))
 const fixtureId=await evaluate(`(async()=>{const {session}=await import('./engine.js'),id=Date.now()-12000,t={...session('本机摄像头'),id,end:id+10000,driverId:'a',driverName:'合成司机甲',valid:40,assessed:40,risk:0,samples:[{n:0,at:id,valid:false},{n:10,at:id+1000,valid:true,f:.2,d:.3},{n:20,at:id+2000,valid:true,f:.4,d:.5},{n:30,at:id+3000,valid:false},{n:40,at:id+4000,valid:false},{n:50,at:id+5000,valid:true,f:.7,d:.8},{n:60,at:id+6000,valid:false,observation:'pose-limited'},{n:70,at:id+7000,valid:true,f:.3,d:.4},{n:80,at:id+8000,valid:false}],events:[{name:'驾驶员身份未确认',alert:true,severity:'预警',detector:'监测质量',scope:'session-quality',at:id+3000,triggerAt:id+4000,len:10,metrics:{identityPaused:true,valid:false},reason:'合成原因'}]};window.fixture=t;
 await new Promise((resolve,reject)=>{const r=indexedDB.open('fleetwise-driving',1);r.onsuccess=()=>{const tx=r.result.transaction('reports','readwrite');tx.objectStore('reports').put(t);tx.oncomplete=()=>{r.result.close();resolve()};tx.onerror=reject}});return id})()`)
 await call('Page.reload')
 await waitFor(()=>evaluate("document.querySelector('#identity')?.textContent.includes('合成司机甲')"))
 await evaluate("location.hash='reports'")
 await waitFor(()=>evaluate("!!document.querySelector('[data-action=report"+fixtureId+"]')"))
 await evaluate("document.querySelector('[data-action=report"+fixtureId+"]') .click()")
 await waitFor(()=>evaluate("!!document.querySelector('#historyPlot .trend-gap')"))
 const plot=await evaluate(`({solid:[...document.querySelectorAll('#historyPlot .trend-solid')].map(e=>e.getAttribute('d')),gap:[...document.querySelectorAll('#historyPlot .trend-gap')].map(e=>e.getAttribute('d')),marker:document.querySelector('#historyPlot .identityException')?.getAttribute('title'),pose:document.querySelector('#historyPlot .pose-gap-onset')?.textContent,legend:document.querySelector('#historyPlot .gapLegend')?.textContent,css:getComputedStyle(document.querySelector('#historyPlot .identityException')).backgroundColor})`)
 assert.equal(plot.solid.length,2);assert.ok(plot.gap.every(v=>v.split('M').length>=4));assert.match(plot.marker,/非个人风险/);assert.match(plot.pose,/现场头姿监测/);assert.match(plot.legend,/仅示意，不计入统计/);assert.equal(plot.css,'rgb(225, 36, 59)')
 await evaluate("document.querySelector('#historyPlot [data-action=event0]').click()")
 await waitFor(()=>evaluate("document.querySelector('dialog').open"))
 await evaluate("document.querySelector('#close').click()")
 await evaluate("document.querySelector('[data-action=historyReplay]').click()")
 await waitFor(()=>evaluate("!!document.querySelector('#plot .trend-gap')"))
 assert.equal(await evaluate("document.querySelectorAll('#plot .trend-gap').length"),2)
 const exported=await evaluate(`(async()=>{const {reportDocument}=await import('./report-export.js');const db=await new Promise(resolve=>{const r=indexedDB.open('fleetwise-driving',1);r.onsuccess=()=>resolve(r.result)});const t=await new Promise(resolve=>{const r=db.transaction('reports').objectStore('reports').get(${fixtureId});r.onsuccess=()=>resolve(r.result)});db.close();const before=JSON.stringify(t),doc=reportDocument(t);return {same:before===JSON.stringify(t),valid:t.valid,samples:t.samples.length,hasGap:doc.includes('trend-gap'),hasPose:doc.includes('现场头姿监测'),hasIdentity:doc.includes('#e1243b')}})()`)
 assert.deepEqual(exported,{same:true,valid:40,samples:9,hasGap:true,hasPose:true,hasIdentity:true})
 assert.equal(await evaluate("camRequests"),0)
 console.log('Chart browser passed: historical report and timeline actual SVG solid/dashed segments, red identity click evidence, purple pose-only gap, export unchanged samples/valid stats.')
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}