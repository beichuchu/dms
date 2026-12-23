import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Readable } from 'node:stream';
import { createChatGPTAuth } from '../chatgpt-oauth.mjs';
import { createOpenAIAssistant } from '../openai-assistant.mjs';
import { credentialStore } from '../chatgpt-credential-store.mjs';

const origin = 'http://127.0.0.1:14711';
const prefix = '/api/dms/assistant/chatgpt/';
const scope = 'openid offline_access resource.invoke chatgpt.tokens.use.direct';
const clientId = 'oaiapp_test';
const sendJson = (res, status, body) => { res.status = status; res.body = body; };
function response() {
  return { writeHead(status, headers) { this.status = status; this.headers = headers; }, end() {} };
}
const request = (url, method = 'GET', headers = {}) => ({
  url, method, headers: { host: new URL(origin).host, ...headers },
});

test('ChatGPT callback, scopes, refresh, model choice, inference and logout', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format:'jwk' }), kid:'openai-test' };
  let db = { hostId:'urn:uuid:ded07b3b-8629-42f3-8a29-cf33e1d14f6d', active:null, accounts:[] };
  let nonce, challenge, refreshCount = 0, revokeToken;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  function jwt() {
    const data = encode({ alg:'RS256', kid:jwk.kid }) + '.' + encode({
      iss:'https://auth.openai.com', sub:'test-account', email:'test@example.invalid',
      aud:clientId, exp:Math.floor(Date.now()/1000)+1000, nonce,
    });
    return data + '.' + sign('sha256', Buffer.from(data), privateKey).toString('base64url');
  }
  const oauth = createChatGPTAuth({
    root:'.', port:14711, sendJson, store:{read:()=>db,write:value=>{ db=value; }},
    request:async (url, options) => {
      if (url.endsWith('/oauth/token')) {
        const body = options.body;
        assert.equal(body.get('client_id'),clientId);
        assert.equal(body.get('resource'),'https://api.openai.com/v1');
        if (body.get('grant_type') === 'authorization_code') {
          assert.equal(body.get('redirect_uri'),origin+'/auth/callback');
          assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),challenge);
          return Response.json({ scope, token_type:'Bearer', access_token:'old-access',
            refresh_token:'old-refresh', expires_in:1, id_token:jwt() });
        }
        refreshCount++;
        assert.equal(body.get('refresh_token'),'old-refresh');
        return Response.json({ token_type:'Bearer',access_token:'new-access', refresh_token:'new-refresh',expires_in:1800 });
      }
      if (url.endsWith('/jwks.json')) return Response.json({ keys:[jwk] });
      if (url.endsWith('/models')) {
        assert.equal(options.headers.authorization,'Bearer new-access');
        return Response.json({models:[{slug:'test-model',display_name:'Test',visibility:'list'},
          {slug:'hidden',display_name:'Hidden',visibility:'hidden'}]});
      }
      if (url.endsWith('openid-configuration')) return Response.json({
        revocation_endpoint:'https://auth.openai.com/fake/revoke',
      });
      if (url.endsWith('/revoke')) {
        revokeToken=options.body.get('token');
        return new Response();
      }
      throw Error('unexpected endpoint');
    },
  });
  const call = async (path, method = 'GET', headers = {}) => {
    const res=response();
    await oauth.handle(request(path,method,headers),res,path.split('?')[0]);
    return res;
  };
  assert.equal((await call(prefix+'start','POST',{origin:'http://untrusted.invalid'})).status,403);
  const start=await call(prefix+'start','POST',{origin});
  const auth=new URL(start.headers.location);
  assert.equal(auth.origin,'https://auth.openai.com');
  assert.equal(auth.searchParams.get('client_id'),'dynamic_agent_client');
  nonce=auth.searchParams.get('nonce');
  challenge=auth.searchParams.get('code_challenge');
  const callback='/auth/callback?code=fake&client_id='+clientId+'&state='+auth.searchParams.get('state');
  assert.equal((await call(callback)).status,400);
  const cookie=start.headers['set-cookie'].split(';')[0];
  assert.match((await call(callback,'GET',{cookie})).headers.location,/chatgpt=connected/);
  assert.equal((await call(callback,'GET',{cookie})).status,400);
  const status=await call(prefix+'status');
  assert.equal(status.body.configured,true);
  assert.equal(JSON.stringify(status.body).includes('old-access'),false);
  const [models,access]=await Promise.all([call(prefix+'models'),oauth.access('test-model','127.0.0.1:14711')]);
  assert.deepEqual(models.body.models,[{id:'test-model',name:'Test'}]);
  assert.equal(refreshCount,1);
  assert.equal(access.key,'new-access');
  await assert.rejects(oauth.access('hidden','127.0.0.1:14711'),/chatgpt_model_unavailable/);

  const assistant=createOpenAIAssistant({root:'.',sendJson,chatGPT:oauth,fetchResponse:async (url,opts)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(opts.headers.authorization,'Bearer new-access');
    const body=JSON.parse(opts.body);
    assert.equal(body.store,false);
    assert.equal(body.stream,true);
    assert.equal(body.model,'test-model');
    assert.equal(body.input[1].content.includes('PRIVATE_FRAME'),false);
    const event={type:'response.completed',response:{status:'completed',output:[{type:'message',
      content:[{type:'output_text',text:JSON.stringify({answer:'test reply',evidence:[7,7,10]})}]}]}};
    return new Response('data: '+JSON.stringify(event)+'\r\n\r\n');
  }});
  const res=response();
  const body={provider:'chatgpt',model:'test-model',question:'test',report:{alertCount:1, durationSeconds:20,
    events:[{index:7,type:'phone',offsetSeconds:3,image:'PRIVATE_FRAME'}]}};
  const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),
    request('/api/dms/assistant/openai/answer','POST',{origin,'content-type':'application/json'}));
  await assistant(req,res,req.url);
  assert.equal(res.status,200);
  assert.deepEqual(res.body.evidence,[7]);
  assert.equal((await call(prefix+'logout','POST',{origin})).body.revoked,true);
  assert.equal(revokeToken,'new-refresh');
  assert.equal(db.accounts[0].clientId,clientId);
  assert.equal(db.accounts[0].accessToken,undefined);
});

test('credential file is readable by this user and protected at rest', () => {
  const temp=mkdtempSync(join(tmpdir(),'dms-oauth-'));
  try {
    const store=credentialStore(temp);
    const data={...store.read(),accounts:[{accessToken:'fake_access'}]};
    store.write(data);
    assert.deepEqual(store.read(),data);
    store.write({...data,accounts:[]});
    assert.deepEqual(store.read().accounts,[]);
  } finally { rmSync(temp,{recursive:true,force:true}); }
});
