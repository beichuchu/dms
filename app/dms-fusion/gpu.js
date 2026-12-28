// 浏览器的WebGL设备由浏览器分配，和本机检测服务的适配器编号相互独立
export function hardwareCanvas(){
 try{
  const canvas=new OffscreenCanvas(1,1)
  const gl=canvas.getContext('webgl2',{powerPreference:'high-performance',failIfMajorPerformanceCaveat:true})
  if(!gl||gl.isContextLost())return null
  const info=gl.getExtension('WEBGL_debug_renderer_info')
  const renderer=info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):''
  // 无显示器和远程桌面中仍可能存在软件WebGL，避免把它显示成硬件加速
  if(/SwiftShader|llvmpipe|software rasterizer|Microsoft Basic|WARP/i.test(renderer)){
   gl.getExtension('WEBGL_lose_context')?.loseContext()
   return null
  }
  return canvas
 }catch{return null}
}
