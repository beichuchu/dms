// 在独立线程运行本地六分类分割；只向主线程传回类别，不缓存视频帧
let segmenter,native=true,canvas
async function prepare(target){
 const {FilesetResolver,ImageSegmenter}=await import('./vision_bundle.mjs')
 const files=await FilesetResolver.forVisionTasks(new URL('./wasm',location.href).href)
 const response=await fetch('./visibility.tflite')
 if(!response.ok)throw Error('本地遮挡模型无法读取')
 const buffer=new Uint8Array(await response.arrayBuffer())
 segmenter=await ImageSegmenter.createFromOptions(files,{
  baseOptions:{modelAssetBuffer:buffer,delegate:target?'GPU':'CPU'},canvas:target||new OffscreenCanvas(1,1),
  runningMode:'IMAGE',outputCategoryMask:true,outputConfidenceMasks:false
 })
}
function releaseGPU(){
 try{segmenter?.close()}catch{}
 segmenter=canvas=null
}
// 在连接阶段用空画面编译分割着色器，避免首次运行阻塞人脸跟踪或产生过期结果
async function warmup(){
 try{
  const {hardwareCanvas}=await import('./gpu.js')
  canvas=hardwareCanvas()
  if(!canvas)return
  await prepare(canvas)
  segmenter.segment(new ImageData(288,162),result=>result.categoryMask.getAsUint8Array())
 }catch{releaseGPU()}
}
// 同一份分割模型优先使用浏览器GPU，其次为本机OpenVINO，最后使用浏览器CPU
self.onmessage=async({data})=>{
 const {pixels,width,height,at}=data
 let image=data.image
 function classify(backend){
  segmenter.segment(image,result=>{
   const mask=result.categoryMask
   const classes=mask.getAsUint8Array().slice()
   self.postMessage({classes,width:mask.width,height:mask.height,at,backend},[classes.buffer])
  })
 }
 if(canvas){
  try{
   if(canvas.getContext('webgl2').isContextLost())throw Error('分割上下文已失效')
   if(!image)image=await createImageBitmap(new ImageData(pixels,width,height))
   classify('gpu')
   image.close()
   return
  }catch{releaseGPU()}
 }
 if(native&&pixels&&height<=768){
  try{
   const response=await fetch('/api/dms/yolo/segment',{
    method:'POST',headers:{'content-type':'application/octet-stream'},body:pixels,
    signal:AbortSignal.timeout(3300),redirect:'error',mode:'same-origin'
   })
   if(!response.ok)throw Error('本机分割服务不可用')
   const classes=new Uint8Array(await response.arrayBuffer())
   if(classes.length!==width*height)throw Error('分割结果尺寸无效')
   self.postMessage({classes,width,height,at,backend:'cpu'},[classes.buffer])
   image?.close()
   return
  }catch{native=false}
 }
 try{
  if(!segmenter)await prepare(null)
  if(!image)image=await createImageBitmap(new ImageData(pixels,width,height))
  classify('browser')
 }catch(error){self.postMessage({error:String(error.message)})}
 finally{image?.close()}
}
warmup().then(()=>self.postMessage({ready:true}))
