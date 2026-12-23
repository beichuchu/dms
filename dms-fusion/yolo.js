const behaviorRules = {
  phone: {name:'手机使用', warning:1000, high:3000},
  smoking: {name:'吸烟', warning:1000, high:3000},
  drinking: {name:'喝水', warning:1200},
  hands_off: {name:'双手离盘', warning:1000}
}
const gapMs = 950
const intervalMs = 160

export function createBehaviorTracker() {
  const tracks = new Map()
  return {
    update(frame, now, index) {
      const added = [], upgraded = []
      if (frame) {
        for (const [key, rule] of Object.entries(behaviorRules)) {
          const box = frame.boxes.find(box => box.en === key)
          if (!box) continue
          let track = tracks.get(key)
          if (!track || frame.at - track.last > gapMs) {
            track = {start:frame.at, last:frame.at, index}
            tracks.set(key, track)
          }
          track.last = frame.at
          const elapsed = frame.at - track.start
          if (elapsed < rule.warning) continue
          const high = rule.high != null && elapsed >= rule.high
          const severity = high ? '高风险' : '预警'
          const seconds = (elapsed / 1000).toFixed(1)
          const reason = `${rule.name}持续检出 ${seconds} 秒，YOLO 置信度 ${Math.round(box.p * 100)}%`
          if (!track.event) {
            track.event = {name:rule.name, at:track.start, index:track.index, alert:true, detector:'YOLO'}
            added.push(track.event)
          } else if (track.event.severity !== severity) {
            upgraded.push(track.event)
          }
          Object.assign(track.event,{reason,severity,len:elapsed / 100,endIndex:index})
        }
      }
      for (const [key, track] of tracks) if (now - track.last > gapMs) tracks.delete(key)
      return {added,upgraded,active:[...tracks.values()].flatMap(track => track.event ? [track.event] : [])}
    },
    reset() { tracks.clear() }
  }
}

export function createYoloClient() {
  const input = document.createElement('canvas')
  const capture = input.getContext('2d')
  const controller = new AbortController()
  let pending = false, nextAt = 0, fresh = null, latest = null, connection = '正在连接'
  return {
    get connection() { return connection },
    get latest() { return latest && Date.now() - latest.at <= gapMs ? latest : null },
    take() { const frame = fresh; fresh = null; return frame },
    sample(video) {
      if (pending || Date.now() < nextAt || !video.videoWidth) return
      const at = Date.now()
      pending = true
      nextAt = at + intervalMs
      input.width = Math.min(video.videoWidth, 640)
      input.height = Math.max(1, Math.round(video.videoHeight * input.width / video.videoWidth))
      capture.drawImage(video, 0, 0, input.width, input.height)
      input.toBlob(async jpeg => {
        try {
          if (!jpeg || controller.signal.aborted) return
          const response = await fetch('/api/dms/yolo/detect', {
            method:'POST', body:jpeg, signal:controller.signal
          })
          if (!response.ok) throw Error('推理服务不可用')
          const result = await response.json()
          if (!Array.isArray(result.boxes) || !(result.w > 0) || !(result.h > 0)) throw Error('检测结果格式错误')
          latest = fresh = {...result,at,jpeg}
          connection = '已连接'
        } catch {
          latest = fresh = null
          connection = '不可用'
          nextAt = Date.now() + 1000
        } finally { pending = false }
      },'image/jpeg',.82)
    },
    close() { controller.abort() }
  }
}

export function drawYolo(ctx, frame) {
  if (!frame) return
  const sx = ctx.canvas.width / frame.w, sy = ctx.canvas.height / frame.h
  ctx.save()
  ctx.font = 'bold 16px system-ui, sans-serif'
  ctx.lineWidth = 2
  for (const b of frame.boxes) {
    const x = b.x1 * sx, y = b.y1 * sy, label = `${b.cn} ${Math.round(b.p * 100)}%`
    ctx.strokeStyle = ctx.fillStyle = b.en === 'seatbelt' ? '#54efba' : '#ff985a'
    ctx.strokeRect(x, y, (b.x2 - b.x1) * sx, (b.y2 - b.y1) * sy)
    const labelY = Math.max(0, y - 23)
    ctx.fillRect(x, labelY, ctx.measureText(label).width + 10, 23)
    ctx.fillStyle = '#182033'
    ctx.fillText(label, x + 5, labelY + 17)
  }
  ctx.restore()
}

export async function yoloEvidence(frame) {
  const image = await createImageBitmap(frame.jpeg)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = image.width; canvas.height = image.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    drawYolo(ctx, frame)
    return canvas.toDataURL('image/jpeg', .75)
  } finally { image.close() }
}
