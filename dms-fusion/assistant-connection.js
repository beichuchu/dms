const prefix = '/api/dms/assistant/chatgpt/';
const usage = 'https://chatgpt.com/settings/usage';
const transferKey = 'dms-chatgpt-report';

export const connectionMarkup = '<div id="agentConnection" class="stack"><div class="row">' +
  '<label>回答方式 <select id="assistantProvider"><option value="local">本地报告分析</option>' +
  '<option value="chatgpt" disabled>ChatGPT</option><option value="api" disabled>OpenAI API</option></select></label>' +
  '<label id="chatGPTModels" hidden>模型 <select aria-label="ChatGPT 模型"></select></label></div>' +
  '<div class="row"><select id="savedChatGPT" aria-label="已保存的 ChatGPT 账号" hidden></select>' +
  '<button type="button" id="chatGPTStart" class="primary">Continue with ChatGPT</button>' +
  '<button type="button" id="chatGPTLogout" hidden>退出 ChatGPT</button>' +
  '<a href="'+usage+'" target="_blank" rel="noopener noreferrer" id="chatGPTUsage" hidden>管理 ChatGPT 用量</a>' +
  '<small id="assistantConnectionStatus" role="status">正在检查连接</small></div></div>';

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

const reportPrivacy = '云端会收到你的问题和匿名行程摘要。';

export async function bindConnection(root, preferences, selection) {
  const find = key => root.querySelector('#'+key);
  const provider = find('assistantProvider'), models = find('chatGPTModels'), model = models.querySelector('select');
  const saved = find('savedChatGPT'), start = find('chatGPTStart'), logout = find('chatGPTLogout');
  const manage = find('chatGPTUsage'), status = find('assistantConnectionStatus');
  const exactLoopback = location.hostname === '127.0.0.1';
  let connected = false;
  function showStatus() {
    models.hidden = provider.value !== 'chatgpt';
    if (preferences.message) status.textContent = preferences.message;
    else if (provider.value !== 'local') status.textContent = reportPrivacy;
    else if (connected) status.textContent = 'ChatGPT 已连接。';
    else if (!exactLoopback) status.textContent = '请在 127.0.0.1 打开 DMS 以使用 ChatGPT 登录。';
    else status.textContent = '可登录 ChatGPT 后使用套餐内云端回答。';
  }
  provider.onchange = () => {
    preferences.provider = provider.value;
    preferences.message = '';
    showStatus();
  };
  model.onchange = () => { preferences.model = model.value; };
  start.onclick = () => {
    if (!exactLoopback) return;
    try { sessionStorage.setItem(transferKey, JSON.stringify(selection)); } catch {}
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = prefix + 'start' + (saved.value ? '?account='+encodeURIComponent(saved.value) : '');
    document.body.append(form);
    form.submit();
  };
  logout.onclick = async () => {
    logout.disabled = true;
    try {
      const response = await fetch(prefix+'logout', {method:'POST',signal:AbortSignal.timeout(29000)});
      if (!response.ok) throw Error();
      const {revoked} = await response.json();
      connected = false;
      logout.hidden = manage.hidden = true;
      provider.querySelector('[value=chatgpt]').disabled = true;
      if (provider.value === 'chatgpt') provider.value = preferences.provider = 'local';
      preferences.message = revoked ? '已退出 DMS 的 ChatGPT 连接。' :
        '已在本机退出。请在 ChatGPT 设置中确认应用授权已撤销。';
    } catch {
      preferences.message = '退出请求失败，请重试。';
    } finally {
      logout.disabled = false;
      showStatus();
    }
  };
  start.disabled = !exactLoopback;
  const [session, api] = await Promise.all([
    exactLoopback ? get(prefix+'status').catch(()=>null) : null,
    get('/api/dms/assistant/openai/status').catch(()=>null),
  ]);
  if (!root.isConnected) return;
  provider.querySelector('[value=api]').disabled = !api?.configured;
  if (preferences.provider === 'api' && api?.configured) provider.value = 'api';
  connected = session?.configured === true;
  if (session?.accounts?.length) {
    saved.hidden = false;
    saved.replaceChildren(new Option('添加 ChatGPT 账号',''), ...session.accounts.map(
      (account,i)=>new Option(account.email || 'ChatGPT 账号 '+(i+1),account.clientId)));
    saved.value = session.active ?? '';
  }
  logout.hidden = manage.hidden = !session?.active;
  showStatus();
  if (!connected) return;
  const catalog = await get(prefix+'models').catch(()=>null);
  if (!root.isConnected) return;
  if (!catalog?.models?.length) {
    if (!preferences.message) status.textContent = '暂时无法读取可用模型，可以尝试重新登录 ChatGPT。';
    return;
  }
  model.replaceChildren(...catalog.models.map(item=>new Option(item.name,item.id)));
  if ([...model.options].some(item => item.value === preferences.model)) model.value = preferences.model;
  provider.querySelector('[value=chatgpt]').disabled = false;
  if (preferences.provider === 'chatgpt') provider.value = 'chatgpt';
  showStatus();
}
