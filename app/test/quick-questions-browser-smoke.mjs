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
 localStorage.setItem('fleetwise.drivers.v1',JSON.stringify([{id:'synthetic',name:'合成测试司机',code:'TEST'}]));
 window.providerCalls=[];const original=window.fetch.bind(window);
 window.fetch=(url,opt)=>{
  const p=String(url)
  if(p==='/api/dms/assistant/openai/status')return Promise.resolve(new Response(JSON.stringify({configured:true,qwenAvailable:true}),{headers:{'content-type':'application/json'}}))
  if(p==='/api/dms/assistant/answer'||p==='/api/dms/assistant/openai/answer'){
   const body=JSON.parse(opt.body);window.providerCalls.push({path:p,provider:body.provider,question:body.question});return Promise.resolve(new Response(JSON.stringify({answer:'合成模型回答',evidence:[],model:'fixture'}),{headers:{'content-type':'application/json'}}))
  }
  if(p.endsWith('/chatgpt/status'))return Promise.resolve(new Response(JSON.stringify({configured:false,accounts:[]}),{headers:{'content-type':'application/json'}}));if(p.includes('/chatgpt/'))throw Error('Unexpected OAuth call')
  return original(url,opt)
 }
 `})
 await call('Page.navigate',{url:base+'/dms-fusion/#live'})
 await waitFor(()=>evaluate("typeof document.querySelector('#start')?.onclick==='function'"))
 await evaluate("location.hash='agent'")
 await waitFor(()=>evaluate("document.querySelectorAll('#assistantProvider option').length===2"))
 assert.deepEqual(await evaluate("[...document.querySelector('#assistantProvider').options].map(o=>o.value)"),['qwen','api'])
 assert.equal(await evaluate("document.querySelector('#assistantProvider').value"),'qwen')
 assert.equal(await evaluate("!document.querySelector('#onlineOptions').hidden"),false)
 await evaluate("location.hash='live'")
 await evaluate(`(async()=>{const {session}=await import('./engine.js');const t={...session('本机摄像头'),driverId:'synthetic',driverName:'合成测试司机',driverCode:'TEST',id:1700000000000,end:1700000060000,valid:400,risk:80,events:[{name:'低头',alert:true,severity:'预警',at:1700000001000,len:20,reason:'合成测试'}]};await new Promise((resolve,reject)=>{const r=indexedDB.open('fleetwise-driving',1);r.onsuccess=()=>{const tx=r.result.transaction('reports','readwrite');tx.objectStore('reports').put(t);tx.oncomplete=()=>{r.result.close();resolve()};tx.onerror=reject}})})()`)
 await call('Page.reload');await waitFor(()=>evaluate("typeof document.querySelector('#identity')?.onclick==='function'"))
 await evaluate("document.querySelector('#identity').click()")
 await evaluate("document.querySelector('#chooseDriver').value='synthetic';document.querySelector('#chooseDriver').dispatchEvent(new Event('change'));document.querySelector('#confirmDriver').click()")
 await evaluate("location.hash='agent'")
 await waitFor(()=>evaluate("document.querySelectorAll('.quickQuestions button').length===5"));await evaluate("document.querySelector('#context').value='1700000000000';document.querySelector('#context').dispatchEvent(new Event('change'))");await waitFor(()=>evaluate("document.querySelectorAll('.quickQuestions button').length===9"))
 const expected=await evaluate("import('./quick-questions.js').then(m=>m.quickQuestions)")
 assert.deepEqual(await evaluate("[...document.querySelector('#assistantProvider').options].map(o=>o.value)"),['qwen','api'])
 assert.equal(await evaluate("document.querySelector('#assistantProvider').value"),'qwen')
 assert.equal(expected.length,9)
 for(let i=0;i<9;i++){
  const question=expected[i].question
  assert.equal(await evaluate("document.querySelectorAll('.quickQuestions button')["+i+"].getAttribute('aria-label')"),question)
  await evaluate("document.querySelectorAll('.quickQuestions button')["+i+"].click()")
  assert.equal(await evaluate("[...document.querySelectorAll('#chat .question')].at(-1).textContent"),question)
 }
 const calls=await evaluate("window.providerCalls");assert.equal(calls.length,9)
 assert.ok(calls.every((c,i)=>c.path==='/api/dms/assistant/answer'&&c.provider==='qwen'&&c.question===expected[i].question))
 await evaluate("document.querySelector('#assistantProvider').value='api';document.querySelector('#assistantProvider').dispatchEvent(new Event('change'));document.querySelector('#onlineConnection').value='api';document.querySelector('#onlineConnection').dispatchEvent(new Event('change'));document.querySelectorAll('.quickQuestions button')[0].click()")
 const remote=await evaluate("window.providerCalls.at(-1)");assert.equal(remote.path,'/api/dms/assistant/openai/answer');assert.equal(remote.provider,'api');assert.ok(remote.question.startsWith(expected[0].question));assert.match(remote.question,/结论在前/);assert.match(remote.question,/不逐项复述/)
 assert.equal(await evaluate("document.querySelector('#chatGPTOptions').hidden"),true)
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
 assert.ok(await evaluate("[...document.querySelectorAll('.quickQuestions button')].every(b=>b.getBoundingClientRect().right<=document.querySelector('.quickQuestions').getBoundingClientRect().right+1)"))
 console.log('PASS: actual DMS AI assistant UI, nine exact sent questions, compact mobile layout, synthetic reports only.')
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}