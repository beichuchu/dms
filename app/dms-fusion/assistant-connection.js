const prefix = '/api/dms/assistant/chatgpt/';
const usage = 'https://chatgpt.com/settings/usage';
const transferKey = 'dms-chatgpt-report';

export const connectionMarkup='<div id="agentConnection" class="stack"><div class="row connectionToolbar"><label>回答方式 <select id="assistantProvider"><option value="qwen">本地Qwen（离线）</option><option value="api">OpenAI（在线）</option></select></label><button type="button" id="onlineToggle" aria-expanded="false" aria-controls="onlineOptions" hidden>在线设置 <span id="onlineToggleState" class="chip"></span><span class="connectionChevron" aria-hidden="true">▾</span></button></div><div id="onlineOptions" class="stack" hidden><div class="row"><label>在线连接方式 <select id="onlineConnection"><option value="chatgpt">登录 ChatGPT（套餐授权）</option><option value="api">OpenAI API Key</option></select></label><span class="chip" id="onlineAccountState">尚未验证</span></div><div id="chatGPTOptions" class="stack" hidden><div class="row"><select id="savedChatGPT" aria-label="已保存的ChatGPT连接" hidden></select><button type="button" class="primary" id="chatGPTStart">Continue with ChatGPT</button><button type="button" id="chatGPTLogout" hidden>退出连接</button><a id="chatGPTUsage" href="'+usage+'" target="_blank" rel="noopener noreferrer" hidden>管理 ChatGPT 用量</a></div><label id="chatGPTModels" hidden>模型 <select aria-label="ChatGPT 模型"></select></label></div><p id="apiKeyInfo" class="muted" hidden>使用项目本机 OPENAI_API_KEY（环境变量或 app/.env），与ChatGPT套餐授权区分。不在此页面输入或保存密钥。</p></div><small id="assistantConnectionStatus" role="status">正在检查本机配置</small></div>';
const outcomes = {
  connected:'ChatGPT 已授权。选择 ChatGPT 回答方式后可开始云端问答。',
  denied:'当前账号未授予 ChatGPT 套餐用量权限。',
  permission:'当前账号未授予 ChatGPT 套餐用量权限。',
  cancelled:'ChatGPT 授权已取消。',
  failed:'ChatGPT 授权未完成，请重新登录。',
};

export function returnedReport() {
  const url = new URL(location.href);
  const result = url.searchParams.get('chatgpt');
  if (!result) return {};
  url.searchParams.delete('chatgpt');
  history.replaceState(history.state, '', url);
  let selection;
  try {
    selection = JSON.parse(sessionStorage.getItem(transferKey));
    sessionStorage.removeItem(transferKey);
  } catch {}
  return { selection, message: outcomes[result] ?? '' };
}

async function get(path) {
  const response = await fetch(path, { cache:'no-store', signal:AbortSignal.timeout(14000) });
  if (!response.ok) throw Error();
  return response.json();
}

export const preferredProvider=value=>value==='api'?'api':'qwen'
export async function bindConnection(root,preferences,selection={}){
 const find=key=>root.querySelector('#'+key)
 const provider=find('assistantProvider'),method=find('onlineConnection'),status=find('assistantConnectionStatus'),online=find('onlineOptions'),toggle=find('onlineToggle'),toggleState=find('onlineToggleState')
 const chatOptions=find('chatGPTOptions'),models=find('chatGPTModels'),model=models.querySelector('select'),saved=find('savedChatGPT'),start=find('chatGPTStart'),logout=find('chatGPTLogout'),manage=find('chatGPTUsage'),state=find('onlineAccountState')
 if(!provider||!status)return
 let availability=null,connected=null,busy=false,catalogLoaded=false,expanded=false
 const loopback=location.hostname==='127.0.0.1'
 provider.value=preferences.provider=preferredProvider(preferences.provider)
 method.value=preferences.connection=preferences.connection==='api'?'api':'chatgpt'
 model.onchange=()=>{preferences.model=model.value}
 function showStatus(){
  const isOnline=provider.value==='api',isChat=isOnline&&method.value==='chatgpt'
  toggle.hidden=!isOnline;toggle.setAttribute('aria-expanded',String(isOnline&&expanded));online.hidden=!isOnline||!expanded;status.hidden=isOnline&&!expanded;chatOptions.hidden=!isChat;find('apiKeyInfo').hidden=!isOnline||isChat
  const badge=root.closest('section')?.querySelector('#agentMode')
  if(badge)badge.textContent=isOnline?(isChat?'ChatGPT 在线授权':'OpenAI API（远程）'):'本地Qwen（离线）'
  if(!isOnline){status.textContent=availability===null?'正在检查本机 Qwen。':availability.qwenAvailable?'使用本地Qwen，报告事实由系统计算。':'本地Qwen暂不可用，仍显示内置报告事实。';return}
  if(!isChat){
   state.textContent=availability?.configured?'API Key 已配置':'API Key 未配置';toggleState.textContent=availability===null?'检查中':availability.configured?'已配置':'未配置'
   status.textContent=availability?.configured?'已配置独立 OpenAI API。提问时仅发送脱敏问题和必要统计。':'OpenAI API 尚未配置密钥。可改用登录 ChatGPT 授权；API Key 与ChatGPT套餐不是同一账单。'
   return
  }
  state.textContent=connected?.configured?'套餐授权已连接':connected===null?'等待检查':'尚未授权';toggleState.textContent=connected?.configured?'已连接':connected===null?'检查中':'未连接'
  start.disabled=!loopback||busy;logout.hidden=manage.hidden=!connected?.configured
  models.hidden=!connected?.configured||!catalogLoaded
  status.textContent=preferences.message||(!loopback?'请在127.0.0.1打开本机DMS后登录。':connected?.configured?(catalogLoaded?'已连接ChatGPT授权，提问时使用所选模型及匿名报告统计。':'ChatGPT授权已连接，正在读取可用模型。'):connected===null?'正在检查本机ChatGPT授权…':'请本人通过Continue with ChatGPT登录并授权套餐用量。')
 }
 async function checkChat(){
  if(provider.value!=='api'||method.value!=='chatgpt'||!loopback||busy)return
  busy=true;showStatus()
  try{
   connected=await get(prefix+'status').catch(()=>({configured:false,accounts:[]}))
   if(!root.isConnected)return
   if(Array.isArray(connected.accounts)&&connected.accounts.length){
    saved.replaceChildren(new Option('添加ChatGPT账号',''),...connected.accounts.map((item,i)=>new Option(item.email||'ChatGPT连接 '+(i+1),item.clientId)))
    saved.value=connected.active??'';saved.hidden=false
   }else saved.hidden=true
   if(connected.configured&&!catalogLoaded&&provider.value==='api'&&method.value==='chatgpt'){
    const catalog=await get(prefix+'models').catch(()=>null)
    if(!root.isConnected)return
    if(catalog?.models?.length){model.replaceChildren(...catalog.models.map(item=>new Option(item.name,item.id)));if([...model.options].some(x=>x.value===preferences.model))model.value=preferences.model;catalogLoaded=true}
    else preferences.message='授权已连接，但暂时无法读取模型，请稍后重试或重新登录。'
   }
  }finally{busy=false;if(root.isConnected)showStatus()}
 }
 toggle.onclick=()=>{expanded=!expanded;showStatus()}
 provider.onchange=()=>{preferences.provider=preferredProvider(provider.value);if(provider.value!=='api')expanded=false;preferences.message='';showStatus();checkChat()}
 method.onchange=()=>{preferences.connection=method.value;preferences.message='';showStatus();checkChat()}
 start.onclick=()=>{
  if(!loopback||provider.value!=='api'||method.value!=='chatgpt')return
  try{sessionStorage.setItem(transferKey,JSON.stringify(selection))}catch{}
  const form=document.createElement('form');form.method='POST';form.action=prefix+'start'+(saved.value?'?account='+encodeURIComponent(saved.value):'');document.body.append(form);form.submit()
 }
 logout.onclick=async()=>{
  if(!connected?.configured||busy)return
  busy=true;logout.disabled=true
  try{const response=await fetch(prefix+'logout',{method:'POST',signal:AbortSignal.timeout(29000)});if(!response.ok)throw Error();const {revoked}=await response.json();connected={...connected,configured:false,active:null};catalogLoaded=false;model.replaceChildren();preferences.message=revoked?'已退出本机ChatGPT连接。':'已退出本机连接；可在ChatGPT设置确认授权。'}
  catch{preferences.message='退出连接失败，请重试。'}finally{busy=false;logout.disabled=false;showStatus()}
 }
 showStatus()
 availability=await get('/api/dms/assistant/openai/status').catch(()=>({configured:false,qwenAvailable:false}))
 if(root.isConnected){showStatus();checkChat()}
}