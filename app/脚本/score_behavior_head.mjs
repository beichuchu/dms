// 复用前台实际位置与口部复核规则，对原模型和补充检测进行单帧统计
import {readFileSync} from 'node:fs'
import {driverFrame} from '../dms-fusion/yolo.js'

const rows=readFileSync(process.argv[2],'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line))
const keys=['smoking','drinking']

// 按归一化坐标计算预测框与手工标注的交并比
function overlap(box,[,x,y,w,h],frame){
 const x1=box.x1/frame.w,x2=box.x2/frame.w,y1=box.y1/frame.h,y2=box.y2/frame.h
 const dx=Math.max(0,Math.min(x2,x+w/2)-Math.max(x1,x-w/2))
 const dy=Math.max(0,Math.min(y2,y+h/2)-Math.max(y1,y-h/2))
 return dx*dy/(w*h+(x2-x1)*(y2-y1)-dx*dy)
}

for(const row of rows){
 // 旧版只将人脸关键点有效且框中心落在驾驶员区域内的结果计入个人报告
 const {w,h,metrics}=row
 row.before=driverFrame({w,h,boxes:row.original},metrics).boxes
 row.after=driverFrame(row,metrics).boxes
}

// 一幅画面最多计一次。能形成候选框不代表持续时间、命中次数已足以发出告警
function summary(group,cls){
 const stats={有目标:0,无目标:0}
 for(const name of ['before','after']){
  const data={检出:0,交并比达标:0,误检:0}
  for(const row of group){
   const truth=row.truth.filter(b=>b[0]===cls)
   const boxes=row[name].filter(b=>b.en===keys[cls])
   if(name==='before')stats[truth.length?'有目标':'无目标']++
   if(!boxes.length)continue
   if(truth.length){
    data.检出++
    if(boxes.some(b=>truth.some(t=>overlap(b,t,row)>=.50)))data.交并比达标++
   }else data.误检++
  }
  stats[name==='before'?'原版':'新版']=data
 }
 return stats
}

const report={
  总数:rows.length,主检测框完全一致:rows.filter(r=>JSON.stringify(r.original)===JSON.stringify(r.boxes)).length,
  烟支:summary(rows,0),烟支端面可见:summary(rows.filter(r=>r.tip),0),
  饮水容器:summary(rows,1),底部可见:summary(rows.filter(r=>r.bottom),1)
}
console.log(JSON.stringify(report,null,2))
