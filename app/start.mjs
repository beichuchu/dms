// 一次启动Fusion前台和本机YOLO，结束时只关闭本次启动的两个进程
import {spawn, spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {createServer} from 'node:net'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'

const root=fileURLToPath(new URL('.',import.meta.url))
const port=Number(process.env.PORT||14711)
const yoloPort=Number(process.env.DMS_PORT||8000)
const address='http://127.0.0.1:'
const children=new Set()
let closing=false

// 优先使用明确指定的解释器，其次检查项目环境和本机已有的driver_detect环境
function findPython(){
 const windows=process.platform==='win32'
 const executable=windows?'python.exe':'bin/python'
 const envPython=windows?'Scripts/python.exe':'bin/python'
 const candidates=[join(root,'.venv_yolo',envPython),join(root,'.venv',envPython)]
 const probe=spawnSync('python',['-B','-c','import sys; print(sys.prefix)'],{encoding:'utf8',windowsHide:true})
 const prefix=process.env.CONDA_PREFIX||probe.stdout?.trim()
 if(prefix)candidates.push(join(prefix,executable),join(prefix,'envs','driver_detect',executable))
 candidates.push('python','python3')
 for(const name of process.env.DMS_PYTHON?[process.env.DMS_PYTHON]:candidates){
  if(name.includes('/')||name.includes('\\')){if(!existsSync(name))continue}
  const code="from importlib.util import find_spec; import sys; sys.exit(0 if all(find_spec(p) for p in ['torch','cv2','numpy','ultralytics']) else 1)"
  if(spawnSync(name,['-B','-c',code],{windowsHide:true}).status===0)return name
 }
 throw Error('没有找到推理环境，请用DMS_PYTHON指定已安装Ultralytics和PyTorch的Python解释器')
}

// 端口被占用时不接管也不结束已经存在的服务
function checkPort(value){
 return new Promise((resolve,reject)=>{
  const server=createServer()
  server.once('error',()=>reject(Error('本机端口'+value+'不可用，请检查是否已启动服务')))
  server.listen(value,'127.0.0.1',()=>server.close(resolve))
 })
}
function finish(code){
 if(closing)return
 closing=true
 process.exitCode=code
 for(const child of children)child.kill()
}
function launch(name,cmd,args){
 const child=spawn(cmd,args,{cwd:root,stdio:'inherit',windowsHide:true,env:{
  ...process.env,PORT:String(port),DMS_PORT:String(yoloPort),PYTHONUTF8:'1',
  YOLO_AUTOINSTALL:'false',YOLO_OFFLINE:'true'
 }})
 children.add(child)
 child.once('error',error=>{console.error(name+'无法启动',error.message);finish(1)})
 child.once('exit',code=>{
  children.delete(child)
  if(!closing){console.error(name+'已退出，停止本次联动服务');finish(code||1)}
 })
}
process.on('SIGINT',()=>finish(0))
process.on('SIGTERM',()=>finish(0))
process.on('disconnect',()=>finish(0))
try{
 if(port===yoloPort||![port,yoloPort].every(n=>Number.isInteger(n)&&n>0&&n<=65535))throw Error('PORT和DMS_PORT须为两个不同的有效端口')
 await Promise.all([checkPort(port),checkPort(yoloPort)])
 const python=findPython()
 console.log('推理环境',python)
 launch('YOLO',python,['-B','-u','脚本/web_demo.py'])
 launch('Fusion',process.execPath,['server.mjs'])
 for(let i=0;i<240&&!closing;i++){
  try{
   const weights=await fetch(address+yoloPort+'/api/weights',{signal:AbortSignal.timeout(1200)})
   if((await weights.json()).weights?.inc?.ok){
    const ui=await fetch(address+port+'/dms-fusion/',{signal:AbortSignal.timeout(1200)})
    if(ui.ok){
     console.log('驾驶安全中心已就绪，浏览器打开 '+address+port+'/dms-fusion/')
     console.log('按Ctrl+C停止本次启动的服务')
     break
    }
   }
  }catch{}
  if(i===239)console.warn('仍在等待模型，请查看上方服务输出')
  await delay(500)
 }
}catch(error){console.error('启动失败',error.message);finish(1)}
