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
 if(!localStorage.getItem('fleetwise.drivers.v1'))localStorage.setItem('fleetwise.drivers.v1',JSON.stringify(['a','b','c','d'].map(id=>({id,name:'PRIVATE_'+id,code:id}))));
 localStorage.setItem('fleetwise.active-driver.v1','a');window.modelCalls=[];window.connectionCalls=[];window.loginAction=null;
 HTMLFormElement.prototype.submit=function(){window.loginAction=this.action}
 const realFetch=window.fetch.bind(window);window.fetch=(url,opt)=>{
  const p=String(url),resp=x=>Promise.resolve(new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}}))
  if(p==='/api/dms/assistant/openai/status')return resp({configured:false,qwenAvailable:true})
  if(p.endsWith('/chatgpt/status')){window.connectionCalls.push(p);return resp({configured:true,active:'fixture-client',accounts:[{clientId:'fixture-client',email:'fixture@example.invalid'}]})}
  if(p.endsWith('/chatgpt/models')){window.connectionCalls.push(p);return resp({models:[{id:'fixture-model',name:'Fixture model'}]})}
  if(p==='/api/dms/assistant/answer'||p==='/api/dms/assistant/openai/answer'){window.modelCalls.push({path:p,body:JSON.parse(opt.body)});return resp({answer:'合成模型解读',evidence:[],model:'fixture'})}
  if(p.includes('/chatgpt/'))throw Error('unexpected actual request')
  return realFetch(url,opt)
 }
 `})
 await call('Page.navigate',{url:base+'/dms-fusion/#live'})
 await waitFor(()=>evaluate("document.querySelector('#identity')?.textContent.includes('PRIVATE_a')"))
 await evaluate("location.hash='agent'")
 await waitFor(()=>evaluate("!!document.querySelector('#onlineToggle')"))
 assert.equal(await evaluate("document.querySelector('#onlineToggle').hidden"),true)
 await evaluate("document.querySelector('#assistantProvider').value='api';document.querySelector('#assistantProvider').dispatchEvent(new Event('change'))")
 await waitFor(()=>evaluate("document.querySelector('#onlineToggleState').textContent==='已连接'"))
 assert.equal(await evaluate("document.querySelector('#onlineOptions').hidden"),true)
 assert.equal(await evaluate("document.querySelector('#onlineToggle').getAttribute('aria-expanded')"),'false')
 await evaluate("document.querySelector('#onlineToggle').focus()")
 await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32})
 assert.equal(await evaluate("document.querySelector('#onlineOptions').hidden"),false)
 assert.equal(await evaluate("document.querySelector('#onlineToggle').getAttribute('aria-expanded')"),'true')
 await evaluate("document.querySelector('#onlineToggle').click()")
 assert.equal(await evaluate("document.querySelector('#onlineOptions').hidden"),true)
 await evaluate("document.querySelector('#assistantProvider').value='qwen';document.querySelector('#assistantProvider').dispatchEvent(new Event('change'));location.hash='live'")
 await evaluate(`(async()=>{const {session}=await import('./engine.js');const fixtures=[];let offset=0;for(const [driverId,days,source] of [['a',[1,2,3],'本机摄像头'],['b',[4],'本机摄像头'],['c',[5],'本机摄像头'],['d',[6],'本机摄像头'],['a',[7],'演示回放']])for(const day of days){const id=new Date(2026,11,day,8).getTime()+offset++;fixtures.push({...session(source),driverId,driverName:'PRIVATE_'+driverId,id,end:id+3600000,valid:24000,risk:10,events:[{name:'手机使用',alert:true,severity:'高风险',at:id+1000,len:20,reason:'合成证据',metrics:{valid:true,ear:.31,mar:.12,pitch:0,yaw:0,roll:0,gaze:'前方',level:'高风险'}}]})}await new Promise((resolve,reject)=>{const r=indexedDB.open('fleetwise-driving',1);r.onsuccess=()=>{const tx=r.result.transaction('reports','readwrite');for(const t of fixtures)tx.objectStore('reports').put(t);tx.oncomplete=()=>{r.result.close();resolve()};tx.onerror=reject}})})()`)
 await call('Page.reload')
 await waitFor(()=>evaluate("document.querySelector('#identity').textContent.includes('PRIVATE_a')"))
 await evaluate("location.hash='agent'")
 await waitFor(()=>evaluate("document.querySelector('#context')?.options.length===5&&document.querySelectorAll('.quickQuestions button').length===5"))
 assert.equal(await evaluate("document.querySelector('#context').value"),'all')
 assert.match(await evaluate("document.querySelector('#context option').textContent"),/3 趟/)
 assert.equal(await evaluate("document.querySelector('#assistantProvider').value"),'qwen')
 assert.equal(await evaluate("window.connectionCalls.length"),0)
 for(let i=0;i<5;i++)await evaluate("document.querySelectorAll('.quickQuestions button')["+i+"].click()")
 await waitFor(()=>evaluate("window.modelCalls.length===5"))
 const calls=await evaluate("window.modelCalls")
 assert.ok(calls.every(x=>x.path==='/api/dms/assistant/answer'&&x.body.provider==='qwen'))
 for(const c of calls){const str=JSON.stringify(c.body);assert.ok(!str.includes('PRIVATE_')&&!str.includes('driverId')&&!str.includes('合成证据')&&!str.includes('identity'));assert.deepEqual(c.body.report.events,[])}
 assert.match(await evaluate("document.querySelector('#chat').textContent"),/3 趟真实行程/)
 assert.match(await evaluate("document.querySelector('#chat').textContent"),/同组标准化率/)
 assert.ok(await evaluate("document.querySelectorAll('[data-action^=agentEvidence]').length>0"))
 assert.ok(await evaluate("document.querySelectorAll('[data-action^=agentTrip]').length>0"))
 await evaluate("document.querySelector('#assistantProvider').value='api';document.querySelector('#assistantProvider').dispatchEvent(new Event('change'))")
 await waitFor(()=>evaluate("document.querySelector('#onlineAccountState').textContent.includes('已连接')&&document.querySelector('#chatGPTModels select').value==='fixture-model'"))
 assert.equal(await evaluate("document.querySelector('#onlineOptions').hidden"),true)
 assert.equal(await evaluate("document.querySelector('#onlineToggle').hidden"),false)
 assert.equal(await evaluate("document.querySelector('#assistantConnectionStatus').hidden"),true)
 await evaluate("document.querySelector('#onlineToggle').click()")
 assert.equal(await evaluate("document.querySelector('#onlineOptions').hidden"),false)
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:840,deviceScaleFactor:1,mobile:true})
 assert.ok(await evaluate("document.querySelector('#onlineOptions').scrollWidth<=document.querySelector('#onlineOptions').clientWidth+1"))
 await call('Emulation.clearDeviceMetricsOverride')
 assert.equal(await evaluate("document.querySelector('#chatGPTOptions').hidden"),false)
 assert.match(await evaluate("document.querySelector('#chatGPTStart').textContent"),/Continue with ChatGPT/)
 await evaluate("document.querySelector('#chatGPTStart').click()")
 assert.match(await evaluate("window.loginAction"),/\/api\/dms\/assistant\/chatgpt\/start/)
 await evaluate("document.querySelector('#onlineToggle').click()")
 assert.equal(await evaluate("document.querySelector('#onlineOptions').hidden"),true)
 assert.equal(await evaluate("document.querySelector('#chatGPTModels select').value"),'fixture-model')
 await evaluate("document.querySelectorAll('.quickQuestions button')[3].click()")
 await waitFor(()=>evaluate("window.modelCalls.length===6"))
 const remote=await evaluate("window.modelCalls.at(-1)")
 assert.equal(remote.path,'/api/dms/assistant/openai/answer');assert.equal(remote.body.provider,'chatgpt');assert.equal(remote.body.model,'fixture-model')
 assert.ok(!JSON.stringify(remote.body).includes('PRIVATE_'));assert.match(remote.body.question,/记录跨度3天，有记录3天/);assert.match(remote.body.question,/末7天3趟/);assert.doesNotMatch(remote.body.question,/2026/);assert.match(remote.body.question,/直接给结论/);await waitFor(()=>evaluate("document.querySelector('#chat').textContent.includes('合成模型解读')"));assert.ok(await evaluate("!document.querySelector('#chat').textContent.includes('事实、日期和证据以本地统计为准')"))
 await evaluate("document.querySelector('#onlineToggle').click()")
 await evaluate("document.querySelector('#onlineConnection').value='api';document.querySelector('#onlineConnection').dispatchEvent(new Event('change'))")
 assert.match(await evaluate("document.querySelector('#assistantConnectionStatus').textContent"),/尚未配置密钥/)
 await evaluate("document.querySelectorAll('.quickQuestions button')[3].click()")
 await waitFor(()=>evaluate("window.modelCalls.length===7"))
 assert.equal(await evaluate("window.modelCalls.at(-1).body.provider"),'api')
 await evaluate("document.querySelector('#context').selectedIndex=1;document.querySelector('#context').dispatchEvent(new Event('change'))")
 await waitFor(()=>evaluate("document.querySelectorAll('.quickQuestions button').length===9"))
 assert.equal(await evaluate("document.querySelector('#onlineOptions').hidden"),true)
 assert.equal(await evaluate("document.querySelector('#onlineConnection').value"),'api')
 await evaluate("document.querySelector('#context').value='all';document.querySelector('#context').dispatchEvent(new Event('change'));document.querySelector('#assistantProvider').value='qwen';document.querySelector('#assistantProvider').dispatchEvent(new Event('change'));document.querySelectorAll('.quickQuestions button')[2].click()")
 await waitFor(()=>evaluate("!!document.querySelector('[data-action^=agentEvidence]')"))
 await evaluate("document.querySelector('[data-action^=agentEvidence]').click()")
 await waitFor(()=>evaluate("document.querySelector('dialog').open"))
 assert.match(await evaluate("document.querySelector('#content').textContent"),/合成证据/)
 await evaluate("document.querySelector('#close').click();document.querySelector('[data-action^=agentTrip]').click()")
 await waitFor(()=>evaluate("!document.querySelector('#analysis').hidden"))
 console.log('PASS: real UI defaults to personal history, five exact local aggregate questions, own trips/evidence, single-trip nine questions retained; two online methods, official login button/model and missing key state, all inference/network mocked.')
 await call('Browser.close').catch(()=>{})
}finally{ws?.close();node.kill();browser.kill()}