const prefix = '/api/dms/assistant/chatgpt/';
const usage = 'https://chatgpt.com/settings/usage';
const transferKey = 'dms-chatgpt-report';

export const connectionMarkup = '<div id="agentConnection" class="stack"><div class="row">' +
  '<label>回答方式 <select id="assistantProvider"><option value="local">本地报告分析</option>' +
  '<option value="qwen" disabled>本地Qwen（离线）</option><option value="compatible">自定义API（兼容OpenAI）</option>' +
  '<option value="chatgpt" disabled>ChatGPT</option><option value="api" disabled>OpenAI API</option></select></label>' +
  '<label id="chatGPTModels" hidden>模型 <select aria-label="ChatGPT 模型"></select></label></div>' +
  '<div id="customAPI" hidden><label>接口地址<input id="serviceURL" type="url" maxlength="512" placeholder="https://example.com/v1" autocomplete="off" spellcheck="false"></label>' +
  '<label>模型名<input id="serviceModel" maxlength="150" placeholder="填写服务商提供的模型名" autocomplete="off" spellcheck="false"></label>' +
  '<label>API密钥<input id="serviceKey" type="password" maxlength="4096" placeholder="本机接口可留空" autocomplete="off" spellcheck="false"></label>' +
  '<button type="button" id="clearService">清空设置</button></div>' +
  '<div class="row" id="chatGPTOptions"><select id="savedChatGPT" aria-label="已保存的 ChatGPT 账号" hidden></select>' +
  '<button type="button" id="chatGPTStart" class="primary">Continue with ChatGPT</button>' +
  '<button type="button" id="chatGPTLogout" hidden>退出 ChatGPT</button>' +
  '<a href="'+usage+'" target="_blank" rel="noopener noreferrer" id="chatGPTUsage" hidden>管理 ChatGPT 用量</a>' +
  '</div><small id="assistantConnectionStatus" role="status">正在检查连接</small></div>';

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
  const url = find('serviceURL'), serviceModel = find('serviceModel'), key = find('serviceKey');
  // 仅存在当前页面内存中，返回助手时重新填充。设置不会写入浏览器或报告
  const settings = preferences.settings ??= {url:'',model:'',key:''};
  url.value = settings.url;
  serviceModel.value = settings.model;
  key.value = settings.key;
  url.oninput = () => {
    if (url.value !== settings.url) key.value = settings.key = '';
    settings.url = url.value;
  };
  serviceModel.oninput = () => { settings.model = serviceModel.value; };
  key.oninput = () => { settings.key = key.value; };
  find('clearService').onclick = () => {
    url.value = settings.url = serviceModel.value = settings.model = key.value = settings.key = '';
    url.focus();
  };
  const exactLoopback = location.hostname === '127.0.0.1';
  let connected = false;
  function showStatus() {
    models.hidden = provider.value !== 'chatgpt';
    find('customAPI').hidden = provider.value !== 'compatible';
    find('chatGPTOptions').hidden = ['qwen','compatible'].includes(provider.value);
    const badge = root.closest('section')?.querySelector('#agentMode');
    if (badge) badge.textContent = provider.selectedOptions[0].textContent;
    if (provider.value === 'qwen') status.textContent = '优先使用本机GPU，无法使用时自动切换至CPU。统计由系统计算，模型根据模拟问答微调，解读请结合事件证据复核。';
    else if (provider.value === 'compatible') status.textContent = '支持HTTPS基础地址或完整的/chat/completions地址，本机可用HTTP。提问时仅发送问题与匿名行程摘要，请确认服务商可信。密钥只保留在页面内存中，刷新或修改地址后清除。';
    else if (preferences.message) status.textContent = preferences.message;
    else if (provider.value !== 'local') status.textContent = reportPrivacy;
    else if (connected) status.textContent = 'ChatGPT 已连接。';
    else if (!exactLoopback) status.textContent = '请在 127.0.0.1 打开 DMS 以使用 ChatGPT 登录。';
    else status.textContent = '可登录 ChatGPT 后使用套餐内云端回答。';
  }
  provider.onchange = () => {
    preferences.provider = provider.value;
    preferences.message = '';
    showStatus();
    if (provider.value === 'chatgpt') loadChatGPTModels();
  };
  if (preferences.provider === 'compatible') provider.value = 'compatible';
  showStatus();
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
  provider.querySelector('[value=qwen]').disabled = !api?.qwenAvailable;
  if (preferences.provider === 'qwen' && api?.qwenAvailable) provider.value = 'qwen';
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
  if (connected) {
    provider.querySelector('[value=chatgpt]').disabled = false;
    if (preferences.provider === 'chatgpt') {
      provider.value = 'chatgpt';
      showStatus();
      await loadChatGPTModels();
    }
  }
  // 本地分析和离线Qwen无需向外部服务查询模型清单
  async function loadChatGPTModels() {
    if (model.options.length || model.disabled) return;
    model.disabled = true;
    const catalog = await get(prefix+'models').catch(()=>null);
    model.disabled = false;
    if (!root.isConnected || !connected) return;
    if (!catalog?.models?.length) {
      if (provider.value === 'chatgpt') status.textContent = '暂时无法读取可用模型，可以尝试重新登录ChatGPT。';
      return;
    }
    model.replaceChildren(...catalog.models.map(item=>new Option(item.name,item.id)));
    if ([...model.options].some(item => item.value === preferences.model)) model.value = preferences.model;
    showStatus();
  }
}
