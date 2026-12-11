/**
 * 录音并编码为 ASR 接受的 WAV（单声道、16-bit PCM、16kHz）。
 *
 * AudioContext 使用设备原生采样率；停止录音后再将 PCM 重采样为 16kHz。
 * 录音处理在页面内完成。
 */
export const SAMPLE_RATE = 16000
/** ASR 单次时长上限 120 秒 */
export const MAX_SECONDS = 120

const BUFFER_SIZE = 4096

export type Recording = {
  /** 停止录音并返回 WAV；没有采到声音时返回 null */
  stop: () => Promise<Blob | null>
  /** 放弃录音，释放麦克风 */
  cancel: () => void
  /** 频谱分析节点，只读；采样率与录音一致 */
  analyser: AnalyserNode
}

/** 开始录音；到达时长上限时调用 onLimit，由调用方决定何时 stop */
export const startRecording = async (
  onLimit: () => void, signal: AbortSignal, onInterrupted: () => void,
): Promise<Recording> => {
  // Keep audio playback/capture initialization within the user's gesture.
  // Chromium WebViews do not always accept connecting a native-rate mic to
  // an AudioContext explicitly forced to the ASR wire sample rate.
  let stream: MediaStream | undefined
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let processor: ScriptProcessorNode | undefined
  let analyser: AnalyserNode | undefined
  let released = false
  let ready = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  let rejectStartup: (error: unknown) => void = () => {}
  const startupFailed = () => new DOMException('No live microphone samples', 'NotReadableError')
  const interrupted = () => {
    if (released) return
    if (ready) onInterrupted()
    else rejectStartup(startupFailed())
  }
  const abort = () => {
    rejectStartup(signal.reason)
    release()
  }

  const release = () => {
    if (released) {
      return
    }
    released = true
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    if (processor) {
      processor.onaudioprocess = null
    }
    // 初始化可能只完成了一部分；单个节点断开失败也不能阻止麦克风释放。
    for (const node of [processor, analyser, source]) {
      try {
        node?.disconnect()
      } catch {
        // 继续释放其余资源。
      }
    }
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener('ended', interrupted)
      track.stop()
    }
    void context?.close().catch(() => {})
  }

  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('Microphone API unavailable', 'NotFoundError')
    signal.throwIfAborted()
    signal.addEventListener('abort', abort, {once:true})
    context = new AudioContext()
    const audioContext = context
    if (context.state === 'suspended') void context.resume().catch(() => {})
    const demand = navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    }).then(acquired => {
      if (released) {
        for (const track of acquired.getTracks()) track.stop()
        throw signal.aborted ? signal.reason : startupFailed()
      }
      stream = acquired
      return acquired
    })
    stream = await Promise.race([demand, new Promise<never>((_, reject) => {
      rejectStartup = reject
      // The first request may legitimately wait for a system permission dialog.
      timeout = setTimeout(() => reject(startupFailed()), 60_000)
    })])
    clearTimeout(timeout)
    signal.throwIfAborted()
    const tracks = stream.getAudioTracks()
    if (!tracks.some(track => track.readyState === 'live')) throw startupFailed()
    for (const track of tracks) track.addEventListener('ended', interrupted)
    source = context.createMediaStreamSource(stream)
    processor = context.createScriptProcessor(BUFFER_SIZE, 1, 1)
    // 频谱分析用：串在录音链路中间（原样透传），WebKit 不会处理未连到输出的分析节点
    analyser = context.createAnalyser()
    analyser.fftSize = 512
    analyser.smoothingTimeConstant = 0.2
    // Consume native-rate frames immediately: only the fixed, at-most 3.84 MB
    // wire buffer is retained, even on devices capturing at 48/96 kHz.
    const buffer = new ArrayBuffer(44 + MAX_SECONDS * SAMPLE_RATE * 2)
    const view = new DataView(buffer)
    const ratio = audioContext.sampleRate / SAMPLE_RATE
    let count = 0, frame = 0, weighted = 0
    let limited = false
    let firstSamples: () => void = () => {}
    const waitForSamples = new Promise<void>((resolve, reject) => {
      firstSamples = resolve
      rejectStartup = reject
      timeout = setTimeout(() => reject(startupFailed()), 5_000)
    })
    void waitForSamples.catch(() => {}) // Graph wiring may throw before the await below.
    processor.onaudioprocess = (event) => {
      if (limited || released) return
      const input = event.inputBuffer.getChannelData(0)
      if (input.length === 0 || !tracks.some(track => track.readyState === 'live' && !track.muted)) return
      if (!ready) firstSamples()
      clearTimeout(timeout)
      timeout = setTimeout(interrupted, 5_000)
      for (const sample of input) {
        let position = frame++
        while (count < MAX_SECONDS * SAMPLE_RATE) {
          const end = (count + 1) * ratio
          weighted += sample * (Math.min(frame, end) - position)
          if (frame < end) break
          writePCM(view, count++, weighted / ratio)
          weighted = 0
          position = end
          if (position >= frame) break
        }
        if (count === MAX_SECONDS * SAMPLE_RATE) {
          limited = true
          clearTimeout(timeout)
          onLimit()
          break
        }
      }
    }
    source.connect(analyser)
    analyser.connect(processor)
    // ScriptProcessorNode 只有连到输出才会持续回调；输出缓冲保持静音
    processor.connect(context.destination)
    if (context.state === 'suspended') void context.resume().catch(() => {})
    await waitForSamples
    signal.throwIfAborted()
    ready = true

    return {
      stop: async () => {
        release()
        return count === 0 ? null : finishWav(view, count)
      },
      cancel: release,
      analyser,
    }
  } catch (error) {
    release()
    throw error
  }
}

export const encodeWav = (chunks: readonly Float32Array[], length: number, inputRate: number) => {
  const ratio = inputRate / SAMPLE_RATE
  const samples = Math.min(Math.floor(length / ratio), MAX_SECONDS * SAMPLE_RATE)
  const buffer = new ArrayBuffer(44 + samples * 2)
  const view = new DataView(buffer)
  // Average input over each output sample interval, including fractional edge
  // samples. This limits aliases when reducing 44.1/48 kHz and does not need
  // a second full-sized input buffer. The reader spans ScriptProcessor chunks.
  let block = 0
  let indexInBlock = 0
  let sourceIndex = 0
  for (let at = 0; at < samples; at++) {
    const start = at * ratio
    const end = Math.min((at + 1) * ratio, length)
    let weighted = 0
    while (sourceIndex < end) {
      while (indexInBlock >= chunks[block]!.length) {
        block++
        indexInBlock = 0
      }
      const weight = Math.min(sourceIndex + 1, end) - Math.max(sourceIndex, start)
      weighted += chunks[block]![indexInBlock]! * weight
      if (sourceIndex + 1 > end) break
      sourceIndex++
      indexInBlock++
    }
    writePCM(view, at, weighted / (end - start))
  }
  return finishWav(view, samples)
}

const writePCM = (view: DataView<ArrayBuffer>, at: number, value: number) => {
  const sample = Math.max(-1, Math.min(1, value))
  view.setInt16(44 + at * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
}
const finishWav = (view: DataView<ArrayBuffer>, count: number) => {
  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }
  writeString(0, 'RIFF')
  view.setUint32(4, 36 + count * 2, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // 单声道
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeString(36, 'data')
  view.setUint32(40, count * 2, true)
  return new Blob([new Uint8Array(view.buffer, 0, 44 + count * 2)], { type: 'audio/wav' })
}
