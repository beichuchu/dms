import {isQualityAlert} from './visibility.js'
// Offline Mandarin WAVs from selected Kokoro zf_001; original Huihui retained as local fallback. No browser or remote TTS.
const categories=new Map([["驾驶员身份未确认","identity-check"],["驾驶员身份观察受限","face-unavailable"],["眨眼","blink"],["慢眨眼","slow-blink"],["持续闭眼","closed-eyes"],["哈欠","yawn"],["低头","head-down"],["仰头","head-up"],["持续转头","head-turn"],["视线离开","gaze-away"],["手持电话","phone-held"],["手机使用","phone"],["吸烟","smoke"],["喝水","drink"],["双手离盘","hands-off"],["摄像头被完全遮挡","camera-full"],["摄像头被部分遮挡","camera-partial"],["人脸不在摄像头范围内","face-out"],["侧脸观察受限","pose-limited"],["人脸被遮挡","face-covered"],["人脸关键点不可用","face-unavailable"],["头发遮挡眼睛","hair"],["眼部被遮挡","eye-covered"],["安全带提醒","belt"],["疲劳驾驶","fatigue"],["困倦","fatigue"],["手机出现","phone"],["视线偏离","gaze-away"]])
export function alertAsset(name,high=false,bank='alerts-kokoro'){
 const file=categories.get(name)||'generic'
 const folder=bank==='alerts'?'alerts':'alerts-kokoro'
 return new URL('./'+folder+'/'+file+'-'+(high?'high':'normal')+'.wav',import.meta.url)
}
export function voicePlaybackGain(buffer){
 // Raise the local speech by ~3 dB, cap each decoded clip at 0.94 full scale
 // so louder high-risk recordings never clip. Do not touch system volume.
 let peak=0
 for(let channel=0;channel<(buffer?.numberOfChannels||0);channel++){
  const data=buffer.getChannelData(channel)
  for(let i=0;i<data.length;i++)if(Math.abs(data[i])>peak)peak=Math.abs(data[i])
 }
 return peak>0?Math.min(.95*Math.pow(10,3/20),.94/peak):.95
}
export function createAlertSound({audio=()=>new AudioContext(),fetchAsset=(url,options)=>fetch(url,options),clock=()=>Date.now(),voiceUnavailable=()=>{},audioBlocked=()=>{}}={}){
 let context,enabled=false,tones=[],voiceNode=null,current=null,voiceGeneration=0,lastBlocked=-Infinity,active=null,turnSince=null,turnRepeatAt=-Infinity
 const seen=new WeakMap(),buffers=new Map(),recent=new Map(),queue=[]
 const rankOf=e=>(e.severity||e.metrics?.level)==='高风险'?2:1
 const allowed=(e,{identityConfirmed=true,poseConfirmed=false,anonymousConfirmed=false}={})=>identityConfirmed||isQualityAlert(e)||(poseConfirmed&&e.name==='持续转头'&&e.metrics?.poseOnly)||(anonymousConfirmed&&e.scope==='anonymous-live')
 const isValid=job=>job.preview||active===null||active.has(job.event)
 function stopTones(){for(const t of tones){try{t.stop()}catch{}}tones=[]}
 function cancelCurrent(){voiceGeneration++;const node=voiceNode;voiceNode=null;current=null;if(node){try{node.stop()}catch{}}}
 function stop(){queue.length=0;active=null;turnSince=null;turnRepeatAt=-Infinity;recent.clear();stopTones();cancelCurrent()}
 function tone(high=false){
  if(!enabled||context?.state!=='running')return false
  stopTones()
  const pattern=high?[1120,1450,1120,1450]:[780,980],spacing=high?.16:.26,length=high?.105:.17,peak=high?.20:.16,start=context.currentTime
  for(const [i,hz] of pattern.entries()){
   const osc=context.createOscillator(),gain=context.createGain(),at=start+i*spacing
   osc.type='sine';osc.frequency.value=hz
   gain.gain.setValueAtTime(.001,at);gain.gain.exponentialRampToValueAtTime(peak,at+.018);gain.gain.exponentialRampToValueAtTime(.001,at+length)
   osc.connect(gain).connect(context.destination);osc.start(at);osc.stop(at+length+.015);tones.push(osc)
   osc.onended=()=>{tones=tones.filter(x=>x!==osc);try{osc.disconnect();gain.disconnect()}catch{}}
  }
  return true
 }
 async function resume(){context??=audio();if(context.state==='running')return;let timer;try{await Promise.race([context.resume(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('audio blocked')),2200)})]);if(context.state!=='running')throw Error('audio blocked')}finally{clearTimeout(timer)}}
 function loadVoice(url){
  const key=url.href
  if(!buffers.has(key)){
   const promise=fetchAsset(url,{cache:'force-cache'}).then(r=>{if(!r.ok)throw Error('local clip unavailable');return r.arrayBuffer()}).then(bytes=>context.decodeAudioData(bytes)).catch(e=>{buffers.delete(key);throw e})
   buffers.set(key,promise)
  }
  return buffers.get(key)
 }
 function prune(){for(let i=queue.length-1;i>=0;i--)if(!isValid(queue[i]))queue.splice(i,1)}
 function finish(job,source,gain){
  if(current===job&&voiceNode===source){voiceNode=null;current=null;pump()}
  try{source.disconnect();gain.disconnect()}catch{}
 }
 function start(job,heard){
  current=job;job.committed=heard&&isValid(job);const generation=++voiceGeneration,high=job.rank===2
  const at=context.currentTime+(heard?(high?.67:.50):0)
  const candidates=[alertAsset(job.name,high),alertAsset(job.name,high,'alerts'),alertAsset('',high),alertAsset('',high,'alerts')]
  const unique=[...new Map(candidates.map(url=>[url.href,url])).values()]
  let loading=Promise.reject(Error('voice unavailable'))
  for(const url of unique)loading=loading.catch(()=>loadVoice(url))
  return loading.then(buffer=>{
   if(generation!==voiceGeneration||current!==job)return false
   if((!enabled&&!job.preview)||(!isValid(job)&&!job.committed)||context.state!=='running'){current=null;pump();return false}
   const source=context.createBufferSource(),gain=context.createGain()
   source.buffer=buffer;gain.gain.value=voicePlaybackGain(buffer);source.connect(gain).connect(context.destination)
   voiceNode=source;job.startAt=Math.max(context.currentTime,at)
   if(!job.preview)recent.set(job.name,{rank:job.rank,at:clock()})
   source.onended=()=>finish(job,source,gain)
   source.start(job.startAt);return true
  }).catch(()=>{if(generation===voiceGeneration&&current===job){current=null;if(enabled&&!job.preview)voiceUnavailable();pump()}return false})
 }
 function pump(){
  if(current||!enabled||context?.state!=='running')return false
  prune();queue.sort((a,b)=>b.rank-a.rank||Number(!!a.repeat)-Number(!!b.repeat)||a.at-b.at)
  const job=queue.shift();if(!job)return false
  const heard=tone(job.rank===2);start(job,heard);return heard
 }
 // Only pending/unstarted requests are revoked on ordinary recovery. A completed observation's
 // already audible generic safety phrase is allowed to finish. Confirmed replacement is different.
 function reconcile(events,{wrongPerson=false}={}){
  active=new Set((events||[]).filter(e=>!wrongPerson||isQualityAlert(e)));prune()
  if(current&&!current.preview){
   const wrong=wrongPerson&&!isQualityAlert(current.event)
   const notAudible=!voiceNode||context.currentTime<(current.startAt??Infinity)
   if(wrong||notAudible&&!current.committed&&!isValid(current)){if(notAudible)recent.delete(current.name);stopTones();cancelCurrent()}
  }
  // Repeat a still-active sustained-turn episode only after four seconds of eligible observation.
  // Repetitions are audio-only and yield to newly arrived warnings of the same severity.
  const turn=!wrongPerson&&enabled&&[...active].find(e=>e?.alert&&e.name==='持续转头')
  if(!turn){turnSince=null;turnRepeatAt=-Infinity}
  else{
   const now=clock();turnSince??=now
   const last=Math.max(turnSince,turnRepeatAt,recent.get(turn.name)?.at??-Infinity)
   if(now-last>=4000&&current?.name!==turn.name&&!queue.some(j=>j.name===turn.name)){
    queue.push({event:turn,name:turn.name,rank:rankOf(turn),at:now,repeat:true})
    turnRepeatAt=now
    queue.sort((a,b)=>b.rank-a.rank||Number(!!a.repeat)-Number(!!b.repeat)||a.at-b.at)
    if(queue.length>4)queue.length=4
   }
  }
  // Notify() runs synchronously after reconcile during the same detection tick. Defer the
  // repeat pump so a newly detected urgent warning always gets first choice of the queue.
  queueMicrotask(pump)
 }
 return {
  async enable(){await resume();enabled=true;tone(false)},
  resume,restore(value){enabled=value===true},disable(){enabled=false;stop()},stop,reconcile,get enabled(){return enabled},
  async preview(){
   if(current)return 'busy'
   const generation=voiceGeneration
   try{await resume()}catch{return 'blocked'}
   if(generation!==voiceGeneration||current)return 'cancelled'
   return await start({name:'持续闭眼',rank:1,preview:true},false)?'playing':'unavailable'
  },
  get localVoice(){return true},
  notify(events,scope={}){
   if(!enabled)return {heard:false,spoken:false}
   if(context?.state!=='running'){const now=clock();if(now-lastBlocked>=3000){lastBlocked=now;audioBlocked()}return {heard:false,spoken:false}}
   let queued=false;const now=clock()
   for(const e of events||[]){
    if(!e||typeof e!=='object'||!e.alert||!categories.has(e.name)||!allowed(e,scope))continue
    const rank=rankOf(e),job={event:e,name:e.name,rank,at:now}
    if((seen.get(e)||0)>=rank||!isValid(job))continue
    seen.set(e,rank)
    const old=recent.get(e.name)
    // Coalesce resets/recreated events with the same severity in a short physical episode.
    if(old&&old.rank>=rank&&now-old.at<4000)continue
    if(current?.name===e.name&&current.rank>=rank)continue
    const existing=queue.findIndex(x=>x.name===e.name)
    if(existing>=0){if(queue[existing].rank>rank)continue;queue.splice(existing,1)}
    queue.push(job);queued=true
   }
   queue.sort((a,b)=>b.rank-a.rank||Number(!!a.repeat)-Number(!!b.repeat)||a.at-b.at);if(queue.length>4)queue.length=4
   const heard=pump()
   return {heard,spoken:queued}
  }
 }
}