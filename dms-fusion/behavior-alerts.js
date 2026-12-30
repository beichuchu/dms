const behaviorCues = new Map([
  ['持续闭眼', 'closed-eyes'],
  ['哈欠', 'stay-alert'],
  ['打哈欠', 'stay-alert'],
  ['低头', 'look-ahead'],
  ['仰头', 'look-ahead'],
  ['持续转头', 'look-ahead'],
  ['视线离开', 'look-ahead'],
  ['视线偏离', 'look-ahead'],
  ['手持电话', 'put-phone-down'],
  ['手持手机', 'put-phone-down'],
  ['手机出现', 'stay-alert'],
])

const cuePriority = ['put-phone-down', 'look-ahead', 'stay-alert']
const cueFiles = ['alarm', 'closed-eyes', ...cuePriority]
const reminderInterval = 5000
const alarmInterval = 3500

export function createBehaviorAlerts() {
  let context, buffers, playback
  let enabled = false
  let closedEyesActive = false
  let nextAlarm = 0
  let nextReminder = 0

  function stopPlayback() {
    const previous = playback
    playback = undefined
    if (previous && previous.endsAt > context.currentTime) {
      for (const source of previous.sources) source.stop()
    }
  }

  function play(cues, volume) {
    if (!enabled || context.state !== 'running') return false
    stopPlayback()
    let endsAt = context.currentTime
    const sources = cues.map((cue, index) => {
      const source = context.createBufferSource()
      const gain = context.createGain()
      source.buffer = buffers.get(cue)
      gain.gain.value = volume[index]
      source.connect(gain).connect(context.destination)
      source.start(endsAt)
      endsAt += source.buffer.duration + 0.12
      return source
    })
    playback = { sources, endsAt }
    return true
  }

  function reset() {
    stopPlayback()
    closedEyesActive = false
    nextAlarm = 0
    nextReminder = 0
  }

  return {
    get enabled() { return enabled },
    async resume() {
      if (enabled) await context.resume()
    },
    async enable() {
      context ??= new AudioContext()
      await context.resume()
      if (!buffers) {
        buffers = new Map(await Promise.all(cueFiles.map(async cue => {
          const url = new URL(`./alert-audio/${cue}.wav`, import.meta.url)
          const response = await fetch(url)
          if (!response.ok) throw new Error(`Unable to load alert ${cue}`)
          return [cue, await context.decodeAudioData(await response.arrayBuffer())]
        })))
      }
      enabled = true
    },
    disable() {
      enabled = false
      reset()
    },
    reset,
    preview(urgent = false) {
      return urgent ? play(['alarm', 'closed-eyes'], [0.85, 0.68]) : play(['stay-alert'], [0.52])
    },
    update(events, activeNames, now) {
      if (!enabled) return
      if (context.state !== 'running') throw new Error('Alert audio is suspended')
      const newCues = new Set(events.map(event => behaviorCues.get(event.name) ?? 'stay-alert'))
      const closedEyes = activeNames.some(name => behaviorCues.get(name) === 'closed-eyes')
      const newClosure = !closedEyesActive && (closedEyes || newCues.has('closed-eyes') && now >= nextAlarm)
      closedEyesActive = closedEyes

      if (newClosure) {
        play(['alarm', 'closed-eyes'], [0.85, 0.68])
        nextAlarm = now + alarmInterval
        nextReminder = now + reminderInterval
      } else if (closedEyes) {
        if (now >= nextAlarm && !(playback?.endsAt > context.currentTime)) {
          play(['alarm'], [0.85])
          nextAlarm = now + alarmInterval
        }
      } else if (now >= nextReminder && (!playback || playback.endsAt <= context.currentTime)) {
        const cue = cuePriority.find(name => newCues.has(name))
        if (cue && play([cue], [0.52])) nextReminder = now + reminderInterval
      }
    },
  }
}
