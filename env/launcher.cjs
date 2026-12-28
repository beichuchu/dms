// 便携启动器只负责环境隔离、文件自检和浏览器打开，服务逻辑沿用项目中的start.mjs
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {fork, spawn} = require('node:child_process')
const {createInterface} = require('node:readline')

const root = path.dirname(__dirname)
const app = path.join(root, 'app')
const python = path.join(__dirname, 'py')
const cache = path.join(root, 'cache')
const check = process.argv.includes('--check')
const host = 'http://127.0.0.1:'
let web, backend, service, timer
let closing = false, ready = false

// 固定为两个本机端口，避免读入其他项目遗留的系统变量
function ports() {
  let data
  try {
    data = JSON.parse(fs.readFileSync(path.join(__dirname, 'ports.json'), 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw Error('无法读取env\\ports.json，请检查文件是否完整、JSON格式是否正确。')
  }
  const {PORT, DMS_PORT} = data
  if (PORT === DMS_PORT || ![PORT, DMS_PORT].every(n => Number.isInteger(n) && n >= 1024 && n <= 65535)) {
    throw Error('env\\ports.json中的PORT和DMS_PORT必须是1024到65535之间的两个不同整数。')
  }
  web = host + PORT
  backend = host + DMS_PORT
  return {PORT:String(PORT), DMS_PORT:String(DMS_PORT)}
}

// 只把Windows运行需要的变量传给服务，不读取系统Python、开发环境或外部API密钥
function environment() {
  const env = ports()
  for (const key of ['SystemRoot', 'SystemDrive', 'WINDIR', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS',
                     'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'ProgramFiles', 'ProgramFiles(x86)',
                     'CommonProgramFiles', 'ProgramData', 'USERNAME', 'COMPUTERNAME', 'OS']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const dir of ['tmp', 'profile', 'roaming', 'local', 'yolo', 'torch', 'mpl']) {
    fs.mkdirSync(path.join(cache, dir), {recursive:true})
  }
  const test = path.join(cache, 'tmp', 'write-' + process.pid)
  fs.writeFileSync(test, '', {flag:'wx'})
  fs.unlinkSync(test)
  return Object.assign(env, {
    PATH:[python, __dirname, path.join(env.SystemRoot, 'System32'), env.SystemRoot].join(';'),
    DMS_PYTHON:path.join(python, 'python.exe'), PYTHONUTF8:'1', PYTHONNOUSERSITE:'1',
    PYTHONIOENCODING:'utf-8', PYTHONDONTWRITEBYTECODE:'1',
    DMS_DEVICE:process.env.DMS_DEVICE==='cpu'?'cpu':'auto',
    PYTHONUSERBASE:path.join(cache, 'profile'), USERPROFILE:path.join(cache, 'profile'),
    HOME:path.join(cache, 'profile'), APPDATA:path.join(cache, 'roaming'), LOCALAPPDATA:path.join(cache, 'local'),
    TMP:path.join(cache, 'tmp'), TEMP:path.join(cache, 'tmp'), MPLCONFIGDIR:path.join(cache, 'mpl'),
    TORCH_HOME:path.join(cache, 'torch'), YOLO_CONFIG_DIR:path.join(cache, 'yolo'), MPLBACKEND:'Agg',
    YOLO_OFFLINE:'true', YOLO_AUTOINSTALL:'false', YOLO_VERBOSE:'false', NO_PROXY:'127.0.0.1,localhost'
  })
}

// 逐块核验模型、前端资源、运行库和程序，端口配置允许用户单独修改
function verifyFiles() {
  console.log('正在核对文件，请稍候。自检不需要摄像头。')
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest.json'), 'utf8'))
  const buffer = Buffer.alloc(1024 * 1024)
  let wrong = 0
  for (const [relative, expected] of Object.entries(list)) {
    let fd
    try {
      fd = fs.openSync(path.join(root, relative), 'r')
      const hash = createHash('sha256')
      let length
      while ((length = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
        hash.update(buffer.subarray(0, length))
      }
      if (hash.digest('hex') !== expected) throw Error('校验值不一致')
    } catch {
      if (++wrong <= 8) console.error('文件缺失、无法读取或内容有变动  ' + relative)
    } finally {
      if (fd !== undefined) fs.closeSync(fd)
    }
  }
  if (wrong) throw Error(wrong + '个文件未通过核对，请从原压缩包重新解压到空目录。')
  console.log('文件校验通过，共' + Object.keys(list).length + '个文件。')
}

async function request(url, options) {
  const result = await fetch(url, {...options, signal:AbortSignal.timeout(65000)})
  if (!result.ok) throw Error('请求失败 ' + result.status + ' ' + url)
  return result
}

// 分别运行行为检测和离线报告分析，自检不建立驾驶员档案或报告
async function testModel() {
  const status = await (await request(backend + '/api/weights')).json()
  if (!/^(cpu|(?:dml|cuda):\d+)$/.test(status.device) || status.default !== 'inc' ||
      !['inc', 'baseline', 'wiou'].every(k => status.weights?.[k]?.ok)) {
    throw Error('推理设备或权重状态异常。')
  }
  const response = await request(web + '/api/dms/yolo/detect', {
    method:'POST', headers:{'Content-Type':'image/jpeg','X-DMS-Locate':'1','X-DMS-Cover':'1'}, body:fs.readFileSync(path.join(__dirname, 'check.jpg'))
  })
  const result = await response.json()
  if (result.weights !== 'inc' || result.w !== 640 || result.h !== 360 || !Array.isArray(result.boxes)) {
    throw Error('检测结果格式异常。')
  }
  if(!result.supplement || !Array.isArray(result.candidates) || !result.locatorReady || !Array.isArray(result.locations)) {
    throw Error('烟饮补充检测头或人脸定位模块未能就绪。')
  }
  if(!result.coverReady || !Array.isArray(result.covers))throw Error('口罩复核模型未能就绪。')
  if(!result.deviceName||!result.backend||!/^(cpu|(?:dml|cuda):\d+)$/.test(result.device))throw Error('未返回本次检测设备。')
  console.log('行为检测和烟饮补充检测头  '+result.deviceName+'  |  '+result.backend)
  console.log('Fusion网页、人脸补充定位和口罩复核可用。')
  const mask=await fetch(web+'/api/dms/yolo/segment',{
    method:'POST',headers:{'content-type':'application/octet-stream'},body:Buffer.alloc(288*162*4,255),
    signal:AbortSignal.timeout(10000)
  })
  if(mask.status===503)console.log('分割备用服务不可用。开始监测时将由浏览器运行随附的分割模型。')
  else{
    const pixels=new Uint8Array(await mask.arrayBuffer())
    if(!mask.ok||pixels.length!==288*162||pixels.some(v=>v>=6))throw Error('分割模型输出尺寸或分类异常。')
    console.log('遮挡分割的CPU备用服务可用。浏览器GPU在摄像头启动时单独检测。')
  }
  console.log('正在用模拟数据测试离线Qwen，无需联网。')
  const prompt = {provider:'qwen',question:'总结本次行程',report:{source:'演示回放',observedSeconds:60,
    alertCount:1,highRiskCount:0,riskPercent:1.5,counts:{'低头':1},
    events:[{index:0,name:'低头',severity:'预警',offsetSeconds:12,durationSeconds:1.5}]}}
  const reply = await request(web+'/api/dms/assistant/answer',{
    method:'POST',headers:{Origin:web,'Content-Type':'application/json'},body:JSON.stringify(prompt)
  })
  const answer = await reply.json()
  if(!answer.answer?.includes('模拟') || !answer.answer.includes('低头') || answer.evidence?.[0]!==0) {
    throw Error('离线模型未能按模拟报告返回解读。')
  }
  if(!answer.deviceName||!(answer.device==='cpu'||answer.gpuLayers>0))throw Error('未能核实本次离线模型推理设备。')
  console.log('离线Qwen  '+answer.deviceName+(answer.gpuLayers?'  |  GPU加载'+answer.gpuLayers+'层':''))
  console.log('自检通过。输入为640×360模拟黑帧和一份模拟报告。')
  console.log('自检结束后请双击“启动系统.cmd”使用。')
}

// 断开父子进程通信，让项目启动入口只结束它自己启动的服务
function stop(code = 0) {
  if (closing) return
  closing = true
  process.exitCode = code
  clearTimeout(timer)
  process.stdin.pause()
  process.stdin.unref?.()
  if (!process.stdin.isTTY) process.stdin.destroy()
  if (service?.connected) service.disconnect()
}

function fail(error) {
  if (closing) return
  console.error('操作失败  ' + error.message)
  if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) {
    console.error('请将整个目录放在有写入权限的位置。')
  }
  stop(1)
}

// 地址完全由本机地址及验证过的端口构成，交给Windows默认浏览器
function openPage(address) {
  if (process.env.DMS_NO_BROWSER === '1') return
  const cmd = path.join(process.env.SystemRoot, 'System32', 'cmd.exe')
  const browser = spawn(cmd, ['/d', '/c', 'start', '""', address], {
    windowsHide:true, windowsVerbatimArguments:true, stdio:'ignore'
  })
  const manual = () => console.log('未能打开默认浏览器，请手动访问 ' + address)
  browser.once('error', manual)
  browser.once('exit', code => { if (code) manual() })
  browser.unref()
}

async function onReady() {
  if (ready || closing) return
  ready = true
  clearTimeout(timer)
  if (check) {
    await testModel()
    stop()
    return
  }
  const address = web + '/dms-fusion/'
  console.log('\n驾驶安全中心已就绪  ' + address)
  console.log('使用期间请保留此窗口。停止监控后，回到此窗口按回车键退出。\n')
  openPage(address)
}

function main() {
  console.log('DMS驾驶安全中心  |  Windows x64  |  GPU自动选择版 v2.2\n')
  const env = environment()
  if (check) verifyFiles()
  for (const file of [env.DMS_PYTHON, path.join(app, 'start.mjs'), path.join(app, 'weights', 'inc_yolov8s.pt'),
                      path.join(app, 'dms-fusion', 'face.task'), path.join(app, '脚本', 'web_demo.py')]) {
    if (!fs.existsSync(file)) throw Error('缺少文件 ' + path.relative(root, file) + '，请完整解压。')
  }
  console.log('正在启动本机服务并加载模型，首次启动可能需要稍等。')
  service = fork(path.join(app, 'start.mjs'), [], {cwd:app, env, silent:true, windowsHide:true})
  service.once('error', fail)
  service.once('exit', code => {
    if (!closing) fail(Error('服务提前退出，退出码为' + code + '。请检查上方日志。'))
    else if (code) process.exitCode = 1
    if (!process.exitCode) console.log('本次服务已停止。')
  })
  timer = setTimeout(() => fail(Error('等待服务超时。请检查模型、系统组件和端口占用。')), 300000)
  for (const stream of [service.stdout, service.stderr]) {
    const reader = createInterface({input:stream, crlfDelay:Infinity})
    reader.on('line', line => {
      if (line.startsWith('驾驶安全中心已就绪')) {
        onReady().catch(fail)
        return
      }
      if (line.startsWith('按Ctrl+C') || line.startsWith('starter ready') || line.startsWith('推理环境')) return
      if (line.startsWith('启动失败') || line.includes('已退出，停止本次联动服务') || line.includes('无法启动 ')) {
        fail(Error(line))
        return
      }
      if (line.includes('仍在等待模型')) {
        fail(Error('模型加载时间过长，请查看上方日志并重试。'))
        return
      }
      if (line.startsWith('[demo] 就绪')) return
      console.log(line)
    })
  }
  if (!check) {
    process.stdin.once('data', () => stop())
    process.stdin.once('end', () => stop())
    // Windows控制台或管道仍在等待输入时，退出以服务进程是否结束为准
    process.stdin.unref?.()
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => stop())
}

try { main() } catch (error) { fail(error) }
