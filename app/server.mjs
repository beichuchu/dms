import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, watch, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createOpenAIAssistant } from './openai-assistant.mjs';
import { createChatGPTAuth } from './chatgpt-oauth.mjs';

import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');
const REAL_ROOT = realpathSync(ROOT);
const PORT = Number(process.env.PORT ?? 14711);
const DEV_RELOAD = process.env.DMS_DEV_RELOAD === '1';
const YOLO_PORT = Number(process.env.DMS_PORT ?? 8000);
const ASSISTANT_PORT = Number(process.env.DMS_ASSISTANT_PORT ?? 18082);
if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  console.error('请将PORT设为1到65535之间的端口号');
  process.exit(2);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

// Only files inside ROOT, and never a dotfile: env files are copied into
// this folder and must not be served.
function fileFor(url) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(url, 'http://127.0.0.1').pathname);
  } catch {
    return undefined;
  }
  if (pathname.includes('\0')) return undefined;
  if (pathname.endsWith('/')) pathname += 'index.html';
  const target = resolve(ROOT, '.' + pathname);
  const step = relative(ROOT, target);
  if (step === '' || step.startsWith('..') || isAbsolute(step)) return undefined;
  if (step.split(sep).some(denied)) return undefined;
  if (!existsSync(target) || !statSync(target).isFile()) return undefined;
  // A symlink inside ROOT can point anywhere; the lexical check above cannot see that.
  let real;
  try {
    real = realpathSync(target);
  } catch {
    return undefined;
  }
  if (!real.startsWith(REAL_ROOT + sep)) return undefined;
  if (relative(REAL_ROOT, real).split(sep).some(denied)) return undefined;
  return target;
}

function denied(segment) {
  return segment.startsWith('.') || ['node_modules','数据集','训练','weights','runs','ultralytics'].includes(segment.toLowerCase());
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
function isLocalHost(host) {
  if (typeof host !== 'string') return false;
  return LOCAL_HOSTS.has(host.replace(/:\d+$/, '').toLowerCase());
}

const RELOAD_PATH = "/__reload";
const RELOAD_CLIENT = "<script>(function connect(){var socket=new WebSocket('ws://'+location.host+'/__reload'); socket.onmessage=function(){if(!document.body.dataset.monitoring)location.reload()}; socket.onclose=function(){setTimeout(connect,1000)}})();</script>";
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const RELOAD_FRAME = Buffer.concat([Buffer.from([0x81, 6]), Buffer.from('reload')]);
const CLOSE_OPCODE = 0x8;
const CLOSE_FRAME = Buffer.from([0x88, 0]);

const clients = new Set();
const REVIEW_STORE_DIR = resolve(ROOT, '.data');
const REVIEW_STORE_FILE = resolve(REVIEW_STORE_DIR, 'dms-reviews.json');
const REVIEWABLE_EVENTS = new Map([
  ['EVT-20250916-143208', { type: 'drowsy', title: '持续闭眼' }],
  ['EVT-20250916-142541', { type: 'phone', title: '手持电话' }],
  ['EVT-20250916-141916', { type: 'gaze', title: '视线偏离' }],
  ['EVT-20250916-140652', { type: 'belt', title: '安全带提醒' }],
  ['EVT-20250916-135803', { type: 'distract', title: '短时分心' }],
]);

function readReviewStore() {
  if (!existsSync(REVIEW_STORE_FILE)) return [];
  try {
    const store = JSON.parse(readFileSync(REVIEW_STORE_FILE, 'utf8'));
    return Array.isArray(store.reviews) ? store.reviews : [];
  } catch {
    return [];
  }
}

function writeReviewStore(reviews) {
  mkdirSync(REVIEW_STORE_DIR, { recursive: true });
  const temporaryFile = REVIEW_STORE_FILE + '.tmp';
  writeFileSync(temporaryFile, JSON.stringify({ reviews }, null, 2), 'utf8');
  renameSync(temporaryFile, REVIEW_STORE_FILE);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

const chatGPT = createChatGPTAuth({ root: ROOT, port: PORT, sendJson });
const handleOpenAI = createOpenAIAssistant({ root: ROOT, sendJson, chatGPT });

async function handleReviewApi(req, res) {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  if (pathname !== '/api/dms/reviews') {
    sendJson(res, 404, { error: 'API route not found' });
    return;
  }
  if (req.method === 'GET') {
    sendJson(res, 200, { reviews: readReviewStore() });
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  let rawBody = '';
  for await (const chunk of req) {
    rawBody += chunk.toString('utf8');
    if (rawBody.length > 8192) {
      sendJson(res, 413, { error: 'Request body too large' });
      return;
    }
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON body' });
    return;
  }
  const event = REVIEWABLE_EVENTS.get(body.eventId);
  if (!event) {
    sendJson(res, 400, { error: 'Unknown event' });
    return;
  }
  const reviewer = typeof body.reviewer === 'string' ? body.reviewer.trim().slice(0, 40) : '';
  if (!reviewer) {
    sendJson(res, 400, { error: 'Reviewer is required' });
    return;
  }

  const reviews = readReviewStore();
  const existingIndex = reviews.findIndex((review) => review.eventId === body.eventId);
  const record = existingIndex >= 0 ? reviews[existingIndex] : {
    eventId: body.eventId,
    eventType: event.type,
    eventTitle: event.title,
    disposition: 'confirmed',
    reviewedBy: reviewer,
    reviewedAt: new Date().toISOString(),
  };
  if (existingIndex < 0) reviews.unshift(record);
  writeReviewStore(reviews);
  sendJson(res, 200, { review: record });
}

async function handleIdentity(req,res) {
 if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||req.headers['x-dms-identity']!=='1'||req.headers['content-type']!=='image/jpeg')
   return sendJson(res,403,{error:'Local same-origin identity request required'});
 const length=Number(req.headers['content-length']);
 if(!Number.isInteger(length)||length<2||length>2*1024*1024)return sendJson(res,400,{error:'Invalid image length'});
 const chunks=[];let received=0;
 for await(const chunk of req){received+=chunk.length;if(received>length)return sendJson(res,400,{error:'Invalid image length'});chunks.push(chunk)}
 const jpeg=Buffer.concat(chunks);
 if(received!==length||jpeg[0]!==255||jpeg[1]!==216)return sendJson(res,400,{error:'Invalid JPEG'});
 try {
 const response=await fetch('http://127.0.0.1:'+YOLO_PORT+'/api/identity',{method:'POST',headers:{'content-type':'image/jpeg','x-dms-local':'1'},body:jpeg,redirect:'error',signal:AbortSignal.timeout(3000)});
 if(!response.ok)return sendJson(res,response.status===400?400:503,{error:'Identity service unavailable'});
 return sendJson(res,200,await response.json());
 }catch{return sendJson(res,503,{error:'Identity service unavailable'})}
}

async function handleYoloApi(req, res, segment) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  if (!Number.isInteger(YOLO_PORT) || YOLO_PORT < 1 || YOLO_PORT > 65535 || YOLO_PORT === PORT) {
    return sendJson(res, 503, { error: 'Invalid YOLO service port' });
  }
  const length = Number(req.headers['content-length']);
  if (segment && (req.headers['content-type'] !== 'application/octet-stream' ||
      length % 1152 !== 0 || length < 96 * 1152 || length > 768 * 1152)) {
    return sendJson(res, 400, { error: 'Expected RGBA rows of 288 pixels' });
  }
  if (!Number.isInteger(length) || length < 1 || length > 2 * 1024 * 1024) {
    return sendJson(res, 400, { error: 'Expected a JPEG frame up to 2 MB' });
  }
  const chunks = [];
  let received = 0;
  for await (const chunk of req) {
    received += chunk.length;
    if (received > length) return sendJson(res, 400, { error: 'Invalid frame length' });
    chunks.push(chunk);
  }
  if (segment) {
    if (received !== length) return sendJson(res, 400, { error: 'Incomplete RGBA frame' });
    try {
      const response = await fetch('http://127.0.0.1:' + YOLO_PORT + '/api/segment', {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.concat(chunks),
        signal: AbortSignal.timeout(3000), redirect: 'error'
      });
      const classes = Buffer.from(await response.arrayBuffer());
      if (!response.ok || classes.length * 4 !== length) throw Error('Invalid mask');
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'content-length': classes.length });
      return res.end(classes);
    } catch {
      return sendJson(res, 503, { error: 'Use browser segmenter' });
    }
  }
  const jpeg = Buffer.concat(chunks);
  if (jpeg.length !== length || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    return sendJson(res, 400, { error: 'Invalid JPEG frame' });
  }
  try {
    const locate = req.headers['x-dms-locate'] === '1' ? '&locate=1' : '';
    const cover = req.headers['x-dms-cover'] === '1' ? '&cover=1' : '';
    const response = await fetch('http://127.0.0.1:' + YOLO_PORT + '/api/detect?w=inc&supplement=1' + locate + cover, {
      method: 'POST',
      headers: { 'content-type': 'image/jpeg' },
      body: jpeg,
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 400) return sendJson(res, 400, { error: 'JPEG画面无法解码或参数无效' });
    if (!response.ok) return sendJson(res, 502, { error: 'YOLO推理失败' });
    const result = await response.json();
    if (result.weights !== 'inc' || !Array.isArray(result.boxes) || !(result.w > 0 && result.h > 0)) {
      return sendJson(res, 502, { error: '行为服务返回了错误的权重或检测格式' });
    }
    return sendJson(res, 200, result);
  } catch (error) {
    return sendJson(res, 503, { error: 'YOLO service unavailable' });
  }
}

async function handleAssistantApi(req, res, path) {
  const status = path === '/api/dms/assistant/status';
  if (req.method !== (status ? 'GET' : 'POST')) {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  const unavailable = () => sendJson(res, status ? 200 : 503, { ready: false });
  if (!Number.isInteger(ASSISTANT_PORT) || ASSISTANT_PORT < 1 || ASSISTANT_PORT > 65535 || ASSISTANT_PORT === PORT) {
    return unavailable();
  }
  let body;
  if (!status) {
    let bytes = 0;
    const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 4096) return sendJson(res, 413, { error: 'Question too large' });
      chunks.push(chunk);
    }
    try {
      const question = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.question;
      if (typeof question !== 'string' || !question.trim() || question.length > 500) throw Error();
      body = JSON.stringify({ question: question.trim() });
    } catch {
      return sendJson(res, 400, { error: 'Invalid question' });
    }
  }
  try {
    const response = await fetch('http://127.0.0.1:' + ASSISTANT_PORT + (status ? '/status' : '/intent'), {
      method: req.method,
      headers: { 'content-type': 'application/json' },
      body, signal: AbortSignal.timeout(status ? 700 : 6000),
    });
    if (!response.ok) return unavailable();
    return sendJson(res, 200, await response.json());
  } catch {
    return unavailable();
  }
}

function withReloadClient(html) {
  if (!DEV_RELOAD) return html;
  const end = html.toLowerCase().lastIndexOf('</body>');
  return end < 0 ? html + RELOAD_CLIENT : html.slice(0, end) + RELOAD_CLIENT + html.slice(end);
}

const server = createServer((req, res) => {
  // DNS rebinding: a page on another origin can resolve its own name to 127.0.0.1.
  if (!isLocalHost(req.headers.host)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  // Older pages open an EventSource here; a 204 ends it with no reconnect.
  if (req.url === RELOAD_PATH) {
    res.writeHead(204, { 'cache-control': 'no-store' });
    res.end();
    return;
  }
  const pathname = (req.url ?? '').split('?')[0];
  if (pathname === '/api/dms/identity') { handleIdentity(req,res).catch(()=>{if(!res.headersSent)sendJson(res,503,{error:'Identity unavailable'});else res.destroy()});return; }
  if (pathname === '/api/dms/yolo/detect' || pathname === '/api/dms/yolo/segment') {
    handleYoloApi(req, res, pathname.endsWith('/segment')).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'Could not process YOLO frame' });
      else res.destroy();
    });
    return;
  }
  if (pathname === '/auth/callback' || pathname.startsWith('/api/dms/assistant/chatgpt/')) {
    chatGPT.handle(req, res, pathname).catch(() => {
      if (!res.headersSent) sendJson(res, 503, { error: 'chatgpt_unavailable' });
      else res.destroy();
    });
    return;
  }
  if (pathname === '/api/dms/assistant/openai/status' || pathname === '/api/dms/assistant/openai/answer' ||
      pathname === '/api/dms/assistant/answer') {
    handleOpenAI(req, res, pathname).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'could_not_process_request' });
      else res.destroy();
    });
    return;
  }
  if (pathname === '/api/dms/assistant/status' || pathname === '/api/dms/assistant/intent') {
    handleAssistantApi(req, res, pathname).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'Could not handle assistant request' });
      else res.destroy();
    });
    return;
  }
  if ((req.url ?? '').startsWith('/api/dms/')) {
    handleReviewApi(req, res).catch((error) => {
      console.error('DMS review API failed: ' + error.message);
      if (!res.headersSent) sendJson(res, 500, { error: 'Could not save review' });
      else res.destroy(error);
    });
    return;
  }
  if (pathname === '/' || pathname === '/dms-fusion') {
    res.writeHead(302, {location:'/dms-fusion/' + (req.url.slice(pathname.length)), 'cache-control':'no-store'});
    res.end();
    return;
  }
  const file = fileFor(req.url ?? '/');
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  if (extname(file) === '.html') {
    res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
    res.end(withReloadClient(readFileSync(file, 'utf8')));
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (
    !DEV_RELOAD || !isLocalHost(req.headers.host) ||
    req.url !== RELOAD_PATH ||
    String(req.headers.upgrade).toLowerCase() !== 'websocket' ||
    typeof key !== 'string'
  ) {
    socket.destroy();
    return;
  }
  const accept = createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
  socket.on('error', () => clients.delete(socket));
  socket.on('close', () => clients.delete(socket));
  socket.on('data', (chunk) => {
    if ((chunk[0] & 0x0f) !== CLOSE_OPCODE) return;
    clients.delete(socket);
    socket.end(CLOSE_FRAME);
  });
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      accept +
      '\r\n\r\n',
  );
  clients.add(socket);
});

server.on('error', (error) => {
  console.error('starter could not listen on ' + PORT + ': ' + (error.code ?? error.message));
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('starter ready http://127.0.0.1:' + PORT);
});

const ROOT_NAME = basename(REAL_ROOT);

let pending;
// The watcher names an event on the watched folder itself with its basename, not a path to check (ONL-2943).
function changed(name) {
  if (!name) return;
  const segments = String(name).split(sep);
  if (segments.length === 1 && segments[0] === ROOT_NAME) return;
  if (segments.some(denied) || !/\.(?:html|css|js|mjs|svg)$/i.test(name)) return;
  clearTimeout(pending);
  pending = setTimeout(() => {
    for (const socket of clients) {
      try {
        socket.write(RELOAD_FRAME);
      } catch {
        clients.delete(socket);
      }
    }
  }, 50);
}
if (DEV_RELOAD) {
  try {
    watch(ROOT, { recursive: true }, (_event, name) => changed(name));
  } catch {
    watch(ROOT, (_event, name) => changed(name));
  }
}

const parentPort =
  process.parentPort ??
  (typeof process.send === 'function'
    ? { on: (_event, listener) => process.on('message', (data) => listener({ data })) }
    : undefined);
if (parentPort) {
  const parentPid = Number(process.env.STARTER_PARENT_PID ?? process.ppid);
  let deadline;
  const arm = (windowMs) => {
    clearTimeout(deadline);
    deadline = setTimeout(() => {
      try {
        process.kill(parentPid, 0);
      } catch (error) {
        if (error.code === 'ESRCH') {
          process.exit(3);
          return;
        }
      }
      arm(windowMs);
    }, windowMs);
  };
  arm(15000);
  parentPort.on('message', (event) => {
    const message = event.data;
    if (message && message.type === 'heartbeat' && Number.isFinite(message.windowMs)) {
      arm(message.windowMs);
    }
  });
}
