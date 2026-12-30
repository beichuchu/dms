import test from 'node:test'
import assert from 'node:assert/strict'
import {createAlertSound,alertAsset,voicePlaybackGain} from '../dms-fusion/alert-sound.js'
import {preferredProvider} from '../dms-fusion/assistant-connection.js'
const flush=()=>new Promise(r=>setImmediate(r))
function fixture({fail=false,delay=false}={}){
 let now=0,unavailable=0,blocked=0,resolveFetch
 const oscs=[],peaks=[],sources=[],requests=[]
 const context={state:'running',currentTime:0,destination:{},resume:async()=>{},
  createOscillator(){const o={frequency:{},connect:g=>g,start(){},stop(){o.stopped=true},disconnect(){}};oscs.push(o);return o},
  createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(v){peaks.push(v)}},connect(){},disconnect(){}}},
  decodeAudioData:async bytes=>({duration:2.5,decoded:bytes.byteLength,numberOfChannels:1,getChannelData:()=>new Float32Array([.2,-.32])}),
  createBufferSource(){const o={connect:g=>g,start(t){o.at=t},stop(){o.stopped=true},disconnect(){}};sources.push(o);return o}}
 const fetchAsset=async url=>{requests.push(url.pathname);if(delay)await new Promise(r=>resolveFetch=r);return {ok:!fail,arrayBuffer:async()=>new ArrayBuffer(24)}}
 const a=createAlertSound({audio:()=>context,fetchAsset,clock:()=>now,voiceUnavailable:()=>unavailable++,audioBlocked:()=>blocked++})
 return {a,context,oscs,peaks,sources,requests,get blocked(){return blocked},resolve:()=>resolveFetch?.(),set time(v){now=v},get unavailable(){return unavailable}}
}
test('only Qwen or OpenAI API preference; old choices default Qwen',()=>{
 for(const old of ['local','chatgpt','compatible',undefined])assert.equal(preferredProvider(old),'qwen')
 assert.equal(preferredProvider('api'),'api')
})
test('local speech completes naturally; escalation and other events are serialized by priority',async()=>{
 const x=fixture(),e={name:'持续闭眼',alert:true,severity:'预警'}
 assert.deepEqual(x.a.notify([e]),{heard:false,spoken:false})
 await x.a.enable();assert.equal(x.a.enabled,true)
 assert.deepEqual(x.oscs.slice(-2).map(o=>o.frequency.value),[780,980])
 x.time=1000;assert.equal(x.a.notify([e],{identityConfirmed:false}).spoken,false)
 assert.deepEqual(x.a.notify([e]),{heard:true,spoken:true});await flush()
 assert.match(x.requests[0],/closed-eyes-normal\.wav$/);assert.equal(x.sources[0].at,.50)
 x.context.currentTime=.6;assert.deepEqual(x.a.notify([e]),{heard:false,spoken:false})
 e.severity='高风险';x.time=1100
 assert.deepEqual(x.a.notify([e]),{heard:false,spoken:true});await flush()
 assert.equal(x.sources.length,1);assert.equal(x.sources[0].stopped,undefined)
 const drink={name:'喝水',alert:true,severity:'预警'};x.a.notify([drink]);x.a.reconcile([e,drink])
 x.context.currentTime=3;x.sources[0].onended();await flush()
 assert.deepEqual(x.oscs.slice(-4).map(o=>o.frequency.value),[1120,1450,1120,1450]);assert.ok(Math.max(...x.peaks)<=.20)
 assert.match(x.requests.at(-1),/closed-eyes-high\.wav$/);assert.equal(x.sources.at(-1).at,3.67);assert.equal(x.sources[0].stopped,undefined)
 assert.deepEqual(x.a.notify([e]),{heard:false,spoken:false})
 // Recovered pending drink is discarded; audible high-risk speech is not interrupted.
 x.context.currentTime=4;x.a.reconcile([]);assert.equal(x.sources[1].stopped,undefined)
 x.sources[1].onended();await flush();assert.equal(x.sources.length,2)
 x.a.disable();assert.equal(x.a.enabled,false)
})
test('missing clip uses local fallback, delayed clip after cancel never plays, unknown strings never spoken',async()=>{
 const f=fixture({fail:true});await f.a.enable();f.a.notify([{name:'手机使用',alert:true,severity:'预警'}]);await flush()
 assert.match(f.requests[0],/phone-normal\.wav$/);assert.match(f.requests[1],/alerts\/phone-normal\.wav$/);assert.ok(f.requests.some(x=>/generic-normal\.wav$/.test(x)));assert.equal(f.unavailable,1);assert.equal(f.sources.length,0)
 const x=fixture({delay:true});await x.a.enable();x.a.notify([{name:'吸烟',alert:true,severity:'预警'}]);x.a.stop();x.resolve();await flush();assert.equal(x.sources.length,0)
 assert.deepEqual(x.a.notify([{name:'未授权未知内容',alert:true,severity:'高风险'}]),{heard:false,spoken:false})
 assert.match(alertAsset('未知',true).pathname,/generic-high\.wav$/)
})

test('decoded speech gain increases about 3dB without clipping loud WAVs',()=>{
 const b=peak=>({numberOfChannels:1,getChannelData:()=>new Float32Array([peak,-peak])})
 assert.ok(Math.abs(20*Math.log10(voicePlaybackGain(b(.25))/.95)-3)<.01)
 const loud=.9372864;assert.ok(voicePlaybackGain(b(loud))*loud<=.94001)
 assert.ok(voicePlaybackGain(b(loud))>.95)
})
test('one-shot preview does not change disabled preference; restored setting waits for activation',async()=>{
 const x=fixture();assert.equal(x.a.enabled,false)
 assert.equal(await x.a.preview(),'playing');assert.equal(x.a.enabled,false);assert.equal(x.sources.length,1)
 assert.match(x.requests[0],/closed-eyes-normal\.wav$/);x.a.stop();assert.equal(x.sources[0].stopped,true)
 x.a.restore(true);x.context.state='suspended';const event={name:'持续闭眼',alert:true,severity:'预警'}
 assert.deepEqual(x.a.notify([event]),{heard:false,spoken:false});assert.equal(x.blocked,1)
 x.context.state='running';assert.equal(x.a.notify([event]).spoken,true);await flush();assert.equal(x.sources.length,2)
 x.a.disable();assert.equal(x.a.enabled,false)
})
test('identity paused still allows only whitelisted session quality speech',async()=>{
 const x=fixture();await x.a.enable();x.time=1000
 const personal={name:'持续闭眼',alert:true,severity:'高风险'},untrusted={name:'摄像头被完全遮挡',alert:true,severity:'高风险'}
 assert.equal(x.a.notify([personal,untrusted],{identityConfirmed:false}).spoken,false)
 const quality={...untrusted,detector:'监测质量',scope:'session-quality'}
 assert.equal(x.a.notify([quality],{identityConfirmed:false}).spoken,true);await flush()
 assert.match(x.requests.at(-1),/camera-full-high\.wav$/);assert.equal(x.a.notify([quality],{identityConfirmed:false}).spoken,false)
})
test('identity quality warning queues without cutting valid existing speech; mute is immediate',async()=>{
 const x=fixture();await x.a.enable();x.time=1000
 const old={name:'摄像头被完全遮挡',alert:true,severity:'预警',detector:'监测质量'},e={name:'驾驶员身份未确认',alert:true,severity:'预警',detector:'监测质量'}
 x.a.reconcile([old]);assert.equal(x.a.notify([old],{identityConfirmed:false}).spoken,true);await flush()
 x.context.currentTime=.6;x.time=1100;x.a.reconcile([e],{wrongPerson:true})
 assert.equal(x.a.notify([e],{identityConfirmed:false}).spoken,true);await flush()
 assert.equal(x.sources.length,1);assert.equal(x.sources[0].stopped,undefined)
 x.context.currentTime=3;x.sources[0].onended();await flush();assert.match(x.requests.at(-1),/identity-check-normal\.wav$/)
 assert.equal(x.a.notify([e],{identityConfirmed:false}).spoken,false)
 x.a.disable();assert.equal(x.sources[1].stopped,true);assert.equal(x.a.notify([{...e}],{identityConfirmed:false}).spoken,false)
})
test('ordinary pose/identity scope transitions preserve audible generic warning, wrong replacement and stop revoke',async()=>{
 const x=fixture();await x.a.enable()
 const turn={name:'持续转头',alert:true,severity:'预警'},gaze={name:'视线离开',alert:true,severity:'预警'}
 x.a.reconcile([turn,gaze]);x.a.notify([turn,gaze]);await flush();x.context.currentTime=.6
 x.a.reconcile([]);assert.equal(x.sources[0].stopped,undefined)
 // Same short episode was recreated by the scene-only state, not a new speech.
 const anon={...turn,scope:'anonymous-live'};x.a.reconcile([anon]);assert.equal(x.a.notify([anon],{identityConfirmed:false,anonymousConfirmed:true}).spoken,false)
 x.a.reconcile([],{wrongPerson:true});assert.equal(x.sources[0].stopped,true)
 x.a.stop();assert.equal(x.sources.length,1)
})
test('bounded queue prefers high-risk jobs and never announces a recovered pending warning',async()=>{
 const x=fixture();await x.a.enable();const head={name:'持续转头',alert:true,severity:'预警'}
 const others=['低头','仰头','哈欠','喝水','吸烟','手机使用'].map((name,i)=>({name,alert:true,severity:i>=4?'高风险':'预警'}))
 x.a.reconcile([head,...others]);x.a.notify([head]);await flush();x.context.currentTime=.7
 x.a.notify(others);x.a.reconcile([head,...others.filter(e=>e.name!=='吸烟')]);x.context.currentTime=3;x.sources[0].onended();await flush()
 assert.match(x.requests.at(-1),/phone-high\.wav$/);assert.ok(!x.requests.some(v=>v.includes('/smoke-')))
 x.a.stop();assert.equal(x.sources[1].stopped,true)
})
test('active sustained turn repeats at 4s intervals without creating any detector event',async()=>{
 const x=fixture();await x.a.enable()
 const turn={name:'持续转头',alert:true,severity:'预警'}
 const history=[turn];x.time=1000;x.a.reconcile(history);x.a.notify(history);await flush()
 x.context.currentTime=3;x.sources[0].onended();await flush()
 x.time=4999;x.a.reconcile(history);await flush();assert.equal(x.sources.length,1)
 x.time=5000;x.a.reconcile(history);await flush();assert.equal(x.sources.length,2)
 x.time=5100;x.a.reconcile(history);assert.equal(x.sources.length,2)
 x.context.currentTime=7;x.sources[1].onended();await flush()
 x.time=9000;x.a.reconcile(history);await flush();assert.equal(x.sources.length,3)
 assert.equal(history.length,1);assert.ok(x.requests.every(u=>u.includes('head-turn-normal.wav')))
 x.context.currentTime=8;x.a.reconcile([]);assert.equal(x.sources[2].stopped,undefined);x.sources[2].onended();await flush()
 x.time=20000;x.a.reconcile([]);assert.equal(x.sources.length,3)
 // A new anonymous episode starts its own eligible 4s clock, not stale previous dwell.
 const site={...turn,scope:'anonymous-live'};x.a.reconcile([site]);x.a.notify([site],{identityConfirmed:false,anonymousConfirmed:true});await flush()
 x.context.currentTime=11;x.sources[3].onended();await flush()
 x.time=23999;x.a.reconcile([site]);assert.equal(x.sources.length,4)
 x.time=24000;x.a.reconcile([site]);await flush();assert.equal(x.sources.length,5)
 x.a.reconcile([site],{wrongPerson:true});assert.equal(x.sources[4].stopped,true)
 x.a.disable();x.time=33000;x.a.reconcile([site]);assert.equal(x.sources.length,5)
})
test('new urgent alert wins over due turn repetition in the same tick',async()=>{
 const x=fixture();await x.a.enable();const turn={name:'持续转头',alert:true,severity:'预警'}
 x.time=1000;x.a.reconcile([turn]);x.a.notify([turn]);await flush()
 x.context.currentTime=3;x.sources[0].onended();await flush()
 const urgent={name:'持续闭眼',alert:true,severity:'高风险'}
 x.time=5000;x.a.reconcile([turn,urgent]);x.a.notify([urgent]);await flush()
 assert.match(x.requests.at(-1),/closed-eyes-high\.wav$/)
 x.context.currentTime=7;x.sources[1].onended();await flush()
 // The same turn may now repeat, after the new urgent warning completes.
 assert.equal(x.sources.length,3);x.a.stop()
})
test('an alert whose tone already began finishes the matching voice despite temporary pose scope loss',async()=>{
 const x=fixture({delay:true});await x.a.enable();const turn={name:'持续转头',alert:true,severity:'预警'}
 x.a.reconcile([turn]);x.a.notify([turn]);await flush();x.a.reconcile([]);x.resolve();await flush()
 assert.equal(x.sources.length,1);assert.match(x.requests.at(-1),/head-turn-normal\.wav$/)
 x.a.reconcile([],{wrongPerson:true});assert.equal(x.sources[0].stopped,true)
})