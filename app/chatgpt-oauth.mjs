import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { credentialStore } from './chatgpt-credential-store.mjs';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const prefix = '/api/dms/assistant/chatgpt/';
const callbackPath = '/auth/callback';
const firstClient = 'dynamic_agent_client';
const scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const cookieName = 'dms_chatgpt_state';
const noCache = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
const random = () => randomBytes(32).toString('base64url');
const issuedClient = value => typeof value === 'string' && /^oaiapp_[A-Za-z0-9_-]{1,200}$/.test(value);

function credentials(data, previousScopes = '') {
  const scopes = (data.scope ?? previousScopes).split(/\s+/);
  if (!data.access_token || String(data.token_type).toLowerCase() !== 'bearer' ||
      !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw Error('invalid_tokens');
  return {
    accessToken: data.access_token, refreshToken: data.refresh_token,
    expires: Date.now() + data.expires_in * 1000, scopes,
  };
}

function canInvoke(account) {
  return account?.scopes?.includes('chatgpt.tokens.use.direct') && account.scopes.includes('resource.invoke');
}

export function createChatGPTAuth({ root, port, sendJson, request = fetch, store = credentialStore(root) }) {
  const origin = 'http://127.0.0.1:' + port;
  const redirectUri = origin + callbackPath;
  const pending = new Map();
  const refreshes = new Map();
  const catalogs = new Map();
  const signingOut = new Set();
  let data;

  function current() {
    data ??= store.read();
    return data;
  }

  function save(next) {
    store.write(next);
    data = next;
  }

  function account(clientId = current().active) {
    return current().accounts.find(item => item.clientId === clientId);
  }

  function replace(item, active = current().active) {
    save({ ...current(), active, accounts: [...current().accounts.filter(a => a.clientId !== item.clientId), item] });
    catalogs.delete(item.clientId);
  }

  async function call(url, init) {
    return request(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) });
  }

  async function form(url, params) {
    return call(url, { method: 'POST', body: new URLSearchParams(params) });
  }

  async function tokens(params) {
    const response = await form(issuer + '/api/accounts/oauth/token', { ...params, resource });
    if (!response.ok) {
      const details = await response.json().catch(() => ({}));
      throw Error(details.error === 'invalid_grant' ? 'reauthorize' : 'chatgpt_token_failed');
    }
    return response.json();
  }

  async function identity(token, clientId, nonce) {
    if (typeof token !== 'string' || token.length > 20000) throw Error('invalid_identity');
    const [head, claims, signature, extra] = token.split('.');
    if (!signature || extra !== undefined) throw Error('invalid_identity');
    const decode = raw => JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const header = decode(head);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw Error('invalid_identity');
    const response = await call(issuer + '/.well-known/jwks.json');
    if (!response.ok) throw Error('invalid_identity');
    const jwk = (await response.json()).keys?.find(key => key.kid === header.kid && key.kty === 'RSA' &&
      (!key.use || key.use === 'sig') && (!key.alg || key.alg === header.alg));
    if (!jwk || !verify('sha256', Buffer.from(head + '.' + claims), createPublicKey({ key: jwk, format: 'jwk' }),
      Buffer.from(signature, 'base64url'))) throw Error('invalid_identity');
    const payload = decode(claims);
    const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (payload.iss !== issuer || !audience.includes(clientId) ||
        ((audience.length > 1 || payload.azp !== undefined) && payload.azp !== clientId) ||
        !Number.isFinite(payload.exp) || payload.exp * 1000 <= Date.now() ||
        payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub) throw Error('invalid_identity');
    return payload;
  }

  function redirect(res, location, state) {
    const expires = state ? 600 : 0;
    res.writeHead(303, { ...noCache, location,
      'set-cookie': cookieName + '=' + (state ?? '') + '; Path=/auth/callback; HttpOnly; SameSite=Lax; Max-Age=' + expires });
    res.end();
  }

  function finish(res, result) {
    return redirect(res, '/dms-fusion/?chatgpt=' + result + '#agent');
  }

  function start(res, clientId) {
    for (const [key, item] of pending) if (item.expires <= Date.now()) pending.delete(key);
    if (pending.size >= 16) return sendJson(res, 429, { error: 'too_many_sign_ins' });
    const returning = clientId ? account(clientId) : null;
    if (clientId && !returning) return sendJson(res, 404, { error: 'unknown_account' });
    const state = random(), nonce = random(), verifier = random();
    const stored = current();
    if (!stored.accounts.length && !pending.size) save(stored);
    pending.set(state, { nonce, verifier, returning, expires: Date.now() + 600000 });
    const params = new URLSearchParams({
      client_id: returning?.clientId ?? firstClient, ext_agent_host_id: stored.hostId, response_type: 'code',
      redirect_uri: redirectUri, scope, resource, state, nonce, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    if (returning) {
      if (returning.idToken) params.set('id_token_hint', returning.idToken);
      if (returning.email) params.set('login_hint', returning.email);
    } else params.set('agent_name_hint', 'DMS Fusion');
    return redirect(res, issuer + '/api/accounts/authorize?' + params, state);
  }

  async function complete(req, res, params) {
    const state = params.get('state');
    const storedState = req.headers.cookie?.split(';').map(part => part.trim())
      .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const attempt = pending.get(state);
    if (!attempt || state !== storedState || attempt.expires <= Date.now()) {
      return sendJson(res, 400, { error: 'invalid_authorization_state' });
    }
    pending.delete(state);
    if (params.has('error')) return finish(res, 'cancelled');
    const code = params.get('code');
    const callbackClient = params.get('client_id');
    const clientId = attempt.returning?.clientId ?? callbackClient;
    if (!code || !issuedClient(clientId) || (callbackClient && callbackClient !== clientId)) {
      return finish(res, 'failed');
    }
    try {
      const result = await tokens({ grant_type: 'authorization_code', client_id: clientId, code,
        code_verifier: attempt.verifier, redirect_uri: redirectUri });
      const claims = await identity(result.id_token, clientId, attempt.nonce);
      const existing = account(clientId);
      if (signingOut.has(clientId) || (existing && existing.subject !== claims.sub)) return finish(res, 'failed');
      const item = { ...credentials(result), clientId, subject: claims.sub, idToken: result.id_token,
        email: typeof claims.email === 'string' ? claims.email : '' };
      replace(item, clientId);
      return finish(res, canInvoke(item) ? 'connected' : 'permission');
    } catch {
      return finish(res, 'failed');
    }
  }

  async function fresh() {
    const saved = account();
    if (!canInvoke(saved) || !saved?.accessToken || signingOut.has(saved.clientId)) throw Error('chatgpt_sign_in_required');
    if (saved.expires > Date.now() + 60000) return saved;
    if (!saved.refreshToken) throw Error('chatgpt_sign_in_required');
    if (!refreshes.has(saved.clientId)) {
      refreshes.set(saved.clientId, (async () => {
        try {
          const result = await tokens({ grant_type: 'refresh_token', client_id: saved.clientId,
            refresh_token: saved.refreshToken });
          if (account(saved.clientId) !== saved) throw Error('chatgpt_sign_in_required');
          const renewed = { ...saved, ...credentials(result, saved.scopes.join(' ')),
            refreshToken: result.refresh_token ?? saved.refreshToken };
          replace(renewed);
          return renewed;
        } catch (error) {
          if (error.message === 'reauthorize' && account(saved.clientId) === saved) {
            replace({ clientId: saved.clientId, subject: saved.subject, email: saved.email });
            throw Error('chatgpt_sign_in_required');
          }
          throw error;
        } finally {
          refreshes.delete(saved.clientId);
        }
      })());
    }
    return refreshes.get(saved.clientId);
  }

  async function models(saved) {
    const cached = catalogs.get(saved.clientId);
    if (cached && cached.expires > Date.now()) return cached.models;
    const response = await call(resource + '/models', { headers: { authorization: 'Bearer ' + saved.accessToken } });
    if (!response.ok) throw Error(response.status === 401 || response.status === 403
      ? 'chatgpt_sign_in_required' : 'chatgpt_models_unavailable');
    const catalog = (await response.json()).models;
    const available = Array.isArray(catalog) ? catalog.filter(m => m.visibility === 'list' &&
      typeof m.slug === 'string' && typeof m.display_name === 'string')
      .map(m => ({ id: m.slug, name: m.display_name })) : [];
    if (!available.length) throw Error('chatgpt_models_unavailable');
    catalogs.set(saved.clientId, { models: available, expires: Date.now() + 300000 });
    return available;
  }

  async function signOut(res) {
    let saved = account();
    if (!saved) return sendJson(res, 200, { revoked: true });
    if (signingOut.has(saved.clientId)) return sendJson(res, 409, { error: 'logout_in_progress' });
    signingOut.add(saved.clientId);
    try {
      await refreshes.get(saved.clientId)?.catch(() => {});
      saved = account(saved.clientId) ?? saved;
      return await revoke(saved, res);
    } finally {
      signingOut.delete(saved.clientId);
    }
  }

  async function revoke(saved, res) {
    const metadata = { clientId: saved.clientId, subject: saved.subject, email: saved.email };
    replace(metadata, current().active === saved.clientId ? null : current().active);
    let revoked = !saved.refreshToken;
    if (!revoked) {
      try {
        const response = await call(issuer + '/.well-known/openid-configuration');
        const endpoint = new URL((await response.json()).revocation_endpoint);
        if (!response.ok || endpoint.origin !== issuer || endpoint.username || endpoint.password) throw Error();
        for (let attempt = 0; attempt < 2 && !revoked; attempt++) {
          try {
            const result = await form(endpoint.href, { token: saved.refreshToken, token_type_hint: 'refresh_token',
              client_id: saved.clientId });
            revoked = result.ok;
            if (result.status < 500) break;
          } catch {}
          if (!revoked && attempt === 0) await new Promise(resolve => setTimeout(resolve, 350));
        }
      } catch {}
    }
    return sendJson(res, 200, { revoked });
  }

  return {
    async handle(req, res, path) {
      if ('http://' + req.headers.host !== origin) return sendJson(res, 403, { error: 'loopback_required' });
      const { searchParams } = new URL(req.url, origin);
      if (path === callbackPath && req.method === 'GET') return complete(req, res, searchParams);
      if (path === prefix + 'status' && req.method === 'GET') {
        const saved = account();
        return sendJson(res, 200, {
          active: current().active,
          accounts: current().accounts.map(({ clientId, email }) => ({ clientId, email })),
          configured: Boolean(saved?.accessToken && canInvoke(saved)),
        });
      }
      if (path === prefix + 'models' && req.method === 'GET') {
        try {
          const saved = await fresh();
          if (!canInvoke(saved)) throw Error('chatgpt_sign_in_required');
          return sendJson(res, 200, { models: await models(saved) });
        } catch (error) {
          return sendJson(res, 503, { error: error.message === 'chatgpt_sign_in_required'
            ? error.message : 'chatgpt_models_unavailable' });
        }
      }
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      if (req.headers.origin !== origin) return sendJson(res, 403, { error: 'invalid_origin' });
      if (path === prefix + 'start') return start(res, searchParams.get('account'));
      if (path === prefix + 'logout') return signOut(res);
      return sendJson(res, 404, { error: 'not_found' });
    },
    async access(model, host) {
      if ('http://' + host !== origin) throw Error('chatgpt_sign_in_required');
      const saved = await fresh();
      if (!canInvoke(saved)) throw Error('chatgpt_sign_in_required');
      const available = await models(saved);
      const chosen = model ? available.find(item => item.id === model) : available[0];
      if (!chosen) throw Error('chatgpt_model_unavailable');
      if (account() !== saved || signingOut.has(saved.clientId)) throw Error('chatgpt_sign_in_required');
      return { key: saved.accessToken, model: chosen.id };
    },
  };
}
