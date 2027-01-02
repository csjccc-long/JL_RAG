import { Authorization } from '@/constants/authorization';
import { useIsDarkTheme } from '@/components/theme-provider';
import api from '@/utils/api';
import { getAuthorization } from '@/utils/authorization-util';
import {
  RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import message from './message';

export type GlyphMoundVariant = 'glyph' | 'dots';
export type VoicePhase = 'idle' | 'listening' | 'thinking';

export interface VoiceWordToken {
  id: number;
  text: string;
  spaceBefore: boolean;
  spawnTime: number;
}

const hn = (a: number, b: number, c: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
};
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};

// 严格对齐参考代码的 4 档字符密度阶梯与粒子飞行/聚焦时间常数
const TIER_FAINT = ".,:;~-=+'";
const TIER_LOW = '()/|1?ijltfrxvnuczj';
const TIER_MID = 'JUYXCLQ0Zmwqpdbkhao';
const TIER_HIGH = '*#%&8$BMW@';

const FLIGHT_DUR = 0.54;
const RESOLVE_DUR = 0.44;

function pickChar(v: number) {
  const tier =
    v < 0.12
      ? TIER_FAINT
      : v < 0.38
        ? TIER_LOW
        : v < 0.62
          ? TIER_MID
          : TIER_HIGH;
  return tier[(Math.random() * tier.length) | 0];
}

interface Particle {
  born: number;
  dur: number;
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  size: number;
}

/**
 * 将已实时降采样为 16kHz Int16 的 PCM 片段零拷贝封装为 WAV（< 0.2ms，不阻塞主线程）
 */
function packInt16ChunksToWav16k(
  chunks: Int16Array[],
  maxSeconds = 20,
): Blob {
  const maxSamples = maxSeconds * 16000;
  let totalSamples = 0;
  let startChunk = chunks.length;
  for (let i = chunks.length - 1; i >= 0; i -= 1) {
    totalSamples += chunks[i].length;
    startChunk = i;
    if (totalSamples >= maxSamples) break;
  }
  if (totalSamples === 0) return new Blob([], { type: 'audio/wav' });

  const dataByteLength = totalSamples * 2;
  const wavBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuffer);
  const writeStr = (pos: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(pos + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const out = new Int16Array(wavBuffer, 44, totalSamples);
  let offset = 0;
  for (let i = startChunk; i < chunks.length; i += 1) {
    out.set(chunks[i], offset);
    offset += chunks[i].length;
  }

  return new Blob([wavBuffer], { type: 'audio/wav' });
}

/**
 * 供独立 AudioButton 复用的 Blob -> 16kHz WAV 转换
 */
export async function convertBlobToWav16k(blob: Blob): Promise<Blob> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return blob;

  const arrayBuffer = await blob.arrayBuffer();
  const decodeCtx = new AudioCtx();
  let audioBuffer: AudioBuffer;
  try {
    audioBuffer = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
  const src = audioBuffer.getChannelData(0);
  const ratio = audioBuffer.sampleRate / 16000;
  const outLen = Math.max(1, Math.floor(src.length / ratio));
  const pcm16 = new Int16Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const s = Math.max(-1, Math.min(1, src[Math.floor(i * ratio)] || 0));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return packInt16ChunksToWav16k([pcm16], 120);
}

/**
 * 将中英文识别结果拆分为自然视觉词块，保留英文词间空格标记
 */
function splitToVisualWords(text: string): { text: string; spaceBefore: boolean }[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const res: { text: string; spaceBefore: boolean }[] = [];
  const regex = /(\s*)([A-Za-z0-9_.'-]+|[\u4e00-\u9fa5]{1,3}|[^\s])/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(trimmed)) !== null) {
    res.push({
      spaceBefore: res.length > 0 && m[1].length > 0,
      text: m[2],
    });
  }
  return res;
}

function joinPrefixAndSpeech(prefix: string, speech: string) {
  const cleanSpeech = speech.trim();
  if (!prefix) return cleanSpeech;
  if (!cleanSpeech) return prefix;
  const needsSpace =
    /[A-Za-z0-9]$/.test(prefix) && /^[A-Za-z0-9]/.test(cleanSpeech);
  return needsSpace ? `${prefix} ${cleanSpeech}` : `${prefix}${cleanSpeech}`;
}

export interface UseInlineVoiceDictationOptions {
  currentValue: string;
  onStreamText: (nextFullText: string) => void;
  hostRef: RefObject<HTMLElement | null>;
  variant?: GlyphMoundVariant;
}

/**
 * 高性能 60fps 内嵌流式字符砂丘语音引擎：
 * 1. 音频采集实时一步降采样为 16kHz Int16，发送切片时零重采样、零主线程卡顿；
 * 2. 移除每帧全画布 CPU `ctx.filter = blur` 重绘，改为 GPU 合成器 `drop-shadow` + 聚焦中央砂丘绘制，60fps 丝滑；
 * 3. 严格还原参考代码：测量同位覆盖层每个词 `<span>` 的真实 `getBoundingClientRect()`，
 *    发光粒子从砂丘顶部精准飞向该词的真实像素位置，抵达后该词从 `blur(7px)` 聚焦凝结显现！
 */
export function useInlineVoiceDictation({
  currentValue,
  onStreamText,
  hostRef,
  variant = 'glyph',
}: UseInlineVoiceDictationOptions) {
  const isDark = useIsDarkTheme();
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [basePrefix, setBasePrefix] = useState('');
  const [wordTokens, setWordTokens] = useState<VoiceWordToken[]>([]);
  const [overlayVisible, setOverlayVisible] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const currentValueRef = useRef(currentValue);
  currentValueRef.current = currentValue;
  const onStreamTextRef = useRef(onStreamText);
  onStreamTextRef.current = onStreamText;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const variantRef = useRef(variant);
  variantRef.current = variant;

  const basePrefixRef = useRef('');
  const wordTokensRef = useRef<VoiceWordToken[]>([]);
  wordTokensRef.current = wordTokens;
  const nextTokenIdRef = useRef(1);
  const spawnedIdsRef = useRef<Set<number>>(new Set());

  const pcm16ChunksRef = useRef<Int16Array[]>([]);
  const totalSamples16kRef = useRef(0);
  const lastSentSamples16kRef = useRef(0);
  const hasSpeechSinceSendRef = useRef(false);
  const streamInFlightRef = useRef(false);
  const sessionIdRef = useRef(0);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  const eng = useRef({
    clock: 0,
    phase: 'idle' as VoicePhase,
    listenStart: 0,
    env: 0,
    micLevel: 0,
    chars: [] as string[],
    particles: [] as Particle[],
    reduced: false,
  });

  const setVoicePhase = useCallback((next: VoicePhase) => {
    eng.current.phase = next;
    if (next === 'listening') {
      eng.current.listenStart = eng.current.clock;
    }
    setPhase(next);
  }, []);

  const stopAudioCapture = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    freqDataRef.current = null;
  }, []);

  /** 增量合并新识别文本：保留已落地前缀词块不重播，新增词块按错峰时间排队由粒子精准飞入 */
  const mergeRecognizedText = useCallback((newSpeech: string) => {
    const clean = newSpeech.trim();
    if (!clean) return;

    const incoming = splitToVisualWords(clean);
    const prev = wordTokensRef.current;

    let common = 0;
    const minLen = Math.min(prev.length, incoming.length);
    while (common < minLen && prev[common].text === incoming[common].text) {
      common += 1;
    }

    if (common === prev.length && common === incoming.length) {
      return;
    }

    const nowClock = eng.current.clock;
    const kept = prev.slice(0, common);
    const added: VoiceWordToken[] = incoming.slice(common).map((item, idx) => ({
      id: nextTokenIdRef.current++,
      text: item.text,
      spaceBefore: item.spaceBefore,
      spawnTime: nowClock + 0.03 + idx * 0.14,
    }));

    const merged = [...kept, ...added];
    wordTokensRef.current = merged;
    setWordTokens(merged);
    onStreamTextRef.current(joinPrefixAndSpeech(basePrefixRef.current, clean));
  }, []);

  const requestTranscribe = useCallback(
    async (
      chunksSnapshot: Int16Array[],
      sid: number,
      isFinal: boolean,
    ) => {
      const wavBlob = packInt16ChunksToWav16k(chunksSnapshot, isFinal ? 60 : 18);
      if (wavBlob.size <= 44) return;

      const audioFile = new File([wavBlob], 'recording.wav', {
        type: 'audio/wav',
      });
      const formData = new FormData();
      formData.append('file', audioFile);
      formData.append('stream', 'false');

      const response = await fetch(api.chatsTranscriptions, {
        method: 'POST',
        headers: {
          [Authorization]: getAuthorization(),
        },
        body: formData,
      });

      const { data, code, message: errMsg } = await response.json();
      if (unmountedRef.current || sid !== sessionIdRef.current) return;

      if (code === 0 && data && data.text) {
        const text = String(data.text).trim();
        if (text.startsWith('**ERROR**')) {
          if (isFinal) {
            message.error(text.replace(/^\*\*ERROR\*\*:\s*/, ''));
          }
        } else if (text) {
          mergeRecognizedText(text);
        }
      } else if (isFinal && errMsg && wordTokensRef.current.length === 0) {
        message.error(errMsg);
      }
    },
    [mergeRecognizedText],
  );

  const triggerIncrementalStream = useCallback(async () => {
    if (
      eng.current.phase !== 'listening' ||
      streamInFlightRef.current ||
      !hasSpeechSinceSendRef.current
    ) {
      return;
    }
    // 至少新增 0.6s 语音才发增量请求
    if (totalSamples16kRef.current - lastSentSamples16kRef.current < 9600) {
      return;
    }

    const sid = sessionIdRef.current;
    const snapshot = pcm16ChunksRef.current.slice();
    lastSentSamples16kRef.current = totalSamples16kRef.current;
    hasSpeechSinceSendRef.current = false;
    streamInFlightRef.current = true;
    try {
      await requestTranscribe(snapshot, sid, false);
    } catch {
      // 中间流式切片偶发网络抖动静默忽略
    } finally {
      streamInFlightRef.current = false;
    }
  }, [requestTranscribe]);

  const scheduleOverlayDismiss = useCallback((sid: number) => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }
    // 等最后一批词的粒子完成飞行与聚焦（~1.05s）再无缝交还给原生 Textarea
    settleTimerRef.current = window.setTimeout(() => {
      if (
        !unmountedRef.current &&
        sid === sessionIdRef.current &&
        eng.current.phase === 'idle'
      ) {
        setOverlayVisible(false);
        setWordTokens([]);
        wordTokensRef.current = [];
        spawnedIdsRef.current.clear();
      }
    }, 1050);
  }, []);

  const start = useCallback(async () => {
    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      message.error('当前浏览器不支持麦克风录音');
      return;
    }

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    stopAudioCapture();
    sessionIdRef.current += 1;

    const prefix = currentValueRef.current.trimEnd();
    basePrefixRef.current = prefix;
    setBasePrefix(prefix);
    wordTokensRef.current = [];
    setWordTokens([]);
    wordRefs.current = [];
    spawnedIdsRef.current.clear();
    eng.current.particles = [];

    pcm16ChunksRef.current = [];
    totalSamples16kRef.current = 0;
    lastSentSamples16kRef.current = 0;
    hasSpeechSinceSendRef.current = false;
    streamInFlightRef.current = false;
    setSeconds(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (unmountedRef.current) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      mediaStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) {
        message.error('当前浏览器不支持 Web Audio 录音');
        stopAudioCapture();
        return;
      }

      const audioCtx = new AudioCtx();
      const inputRate = audioCtx.sampleRate || 48000;
      const ratio = inputRate / 16000;
      const src = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      src.connect(analyser);

      // 实时轻量降采样为 16kHz Int16，避免后续整段重采样卡顿主线程
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (ev) => {
        if (eng.current.phase !== 'listening') return;
        const input = ev.inputBuffer.getChannelData(0);
        const outLen = Math.max(1, Math.floor(input.length / ratio));
        const pcm16 = new Int16Array(outLen);
        let energy = 0;
        for (let i = 0; i < outLen; i += 1) {
          const s = input[Math.floor(i * ratio)] || 0;
          energy += s * s;
          const clamped = s < -1 ? -1 : s > 1 ? 1 : s;
          pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        }
        const rms = Math.sqrt(energy / outLen);
        if (rms > 0.012) {
          hasSpeechSinceSendRef.current = true;
        }
        pcm16ChunksRef.current.push(pcm16);
        totalSamples16kRef.current += outLen;
      };

      const zeroGain = audioCtx.createGain();
      zeroGain.gain.value = 0;
      src.connect(processor);
      processor.connect(zeroGain);
      zeroGain.connect(audioCtx.destination);

      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;
      processorRef.current = processor;
      freqDataRef.current = new Uint8Array(analyser.frequencyBinCount);

      setOverlayVisible(true);
      setVoicePhase('listening');

      // 每 1.5s 触发增量流式识别，边说边让粒子飞向实际文字位置
      pollTimerRef.current = window.setInterval(() => {
        void triggerIncrementalStream();
      }, 1500);
    } catch (err) {
      console.error('Microphone access denied:', err);
      message.error('无法访问麦克风，请检查浏览器权限');
      stopAudioCapture();
      setOverlayVisible(false);
      setVoicePhase('idle');
    }
  }, [setVoicePhase, stopAudioCapture, triggerIncrementalStream]);

  const stop = useCallback(async () => {
    const sid = sessionIdRef.current;
    const finalChunks = pcm16ChunksRef.current.slice();
    const needsFinal =
      totalSamples16kRef.current > 0 &&
      (totalSamples16kRef.current > lastSentSamples16kRef.current + 3200 ||
        wordTokensRef.current.length === 0);

    stopAudioCapture();

    if (!needsFinal) {
      setVoicePhase('idle');
      scheduleOverlayDismiss(sid);
      return;
    }

    setVoicePhase('thinking');
    try {
      await requestTranscribe(finalChunks, sid, true);
    } catch (err) {
      console.error('Final transcription failed:', err);
      if (wordTokensRef.current.length === 0) {
        message.error('语音识别请求失败');
      }
    } finally {
      if (!unmountedRef.current && sid === sessionIdRef.current) {
        setVoicePhase('idle');
        scheduleOverlayDismiss(sid);
      }
    }
  }, [requestTranscribe, scheduleOverlayDismiss, setVoicePhase, stopAudioCapture]);

  const toggle = useCallback(() => {
    if (phase === 'listening') {
      void stop();
      return;
    }
    if (phase === 'thinking') return;
    void start();
  }, [phase, start, stop]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      stopAudioCapture();
    };
  }, [stopAudioCapture]);

  // 60fps 丝滑渲染引擎：字符砂丘 + 精准测量词坐标的粒子剥离飞字 + 词模糊聚焦凝结
  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const e = eng.current;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    e.reduced = mq.matches;
    const onMq = () => {
      e.reduced = mq.matches;
    };
    mq.addEventListener?.('change', onMq);

    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = () => {
      const r = host.getBoundingClientRect();
      // 限制最大 dpr=2，兼顾 Retina 清晰度与 60fps 性能
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = r.width;
      h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let raf = 0;
    let last = performance.now();
    let prevSecs = -1;

    // 砂丘聚焦在输入框底部中央（最大有效宽 440px），既还原参考比例又把绘制量减半保 60fps
    const moundWidth = () => Math.min(w - 16, 440);
    const moundCentre = (t: number) =>
      w * 0.5 + moundWidth() * (0.035 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 2.3 + 1));

    const shape = (x: number, t: number, still: boolean, micBoost: number) => {
      const mw = moundWidth();
      const c = still ? w * 0.5 : moundCentre(t);
      const dx = Math.abs(x - c) / (mw * 0.34);
      const tri = dx < 1 ? (1 - dx) ** 1.15 : 0;
      const gau = Math.exp(-(((x - c) / (mw * 0.16)) ** 2));
      const so = still ? mw * 0.08 : mw * 0.1 * Math.sin(t * 1.3 + 1);
      const sec = 0.3 * Math.exp(-(((x - c - so) / (mw * 0.06)) ** 2));
      const so2 = still ? -mw * 0.12 : -mw * 0.14 * Math.sin(t * 0.7 + 2);
      const third = still
        ? 0
        : 0.22 *
          Math.max(0, Math.sin(t * 1.9)) *
          Math.exp(-(((x - c - so2) / (mw * 0.05)) ** 2));
      const synth = still
        ? 1
        : 0.65 +
          0.22 *
            (0.5 + 0.5 * Math.sin(t * 8.3)) *
            (0.5 + 0.5 * Math.sin(t * 2.9 + 1)) +
          0.08 * Math.sin(t * 11.3 + x * 0.035);
      const loud = still ? 1 : synth * (0.76 + micBoost * 0.85);
      return ((0.6 * tri + 0.4 * gau + sec + third) / 1.05) * loud;
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (document.hidden || w === 0) return;
      e.clock += dt;
      const t = e.clock;

      // 采样真实麦克风能量
      let rawMic = 0;
      if (
        e.phase === 'listening' &&
        analyserRef.current &&
        freqDataRef.current
      ) {
        analyserRef.current.getByteFrequencyData(freqDataRef.current);
        let sum = 0;
        const arr = freqDataRef.current;
        const bins = Math.min(arr.length, 28);
        for (let i = 0; i < bins; i += 1) sum += arr[i];
        rawMic = Math.min(1, sum / (bins * 84));
      }
      e.micLevel += (rawMic - e.micLevel) * (1 - Math.exp(-dt * 14));

      if (e.phase === 'listening') {
        const secs = Math.floor(Math.max(0, t - e.listenStart));
        if (secs !== prevSecs) {
          prevSecs = secs;
          setSeconds(secs);
        }
      } else if (prevSecs !== 0 && e.phase === 'idle') {
        prevSecs = 0;
        setSeconds(0);
      }

      const envTarget =
        e.phase === 'listening' ? 1 : e.phase === 'thinking' ? 0.25 : 0;
      const envRate =
        e.phase === 'listening' ? 4.0 : e.phase === 'thinking' ? 2.8 : 4.8;
      e.env += (envTarget - e.env) * (1 - Math.exp(-dt * envRate));

      const still = e.reduced;
      const tokens = wordTokensRef.current;

      // 1. 更新每个词 <span> 的透明度和模糊聚焦（严格对齐参考代码公式：粒子抵达后才聚焦清晰）
      for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i];
        const el = wordRefs.current[i];
        if (!el) continue;
        const land = tok.spawnTime + (still ? 0 : FLIGHT_DUR);
        const p = clamp01((t - land + 0.1) / RESOLVE_DUR);
        const op = still ? smooth(p * 2) : p <= 0 ? 0 : 0.3 + 0.7 * smooth(p);
        const blur = still ? 0 : 7 * (1 - smooth(p));
        el.style.opacity = op.toFixed(3);
        el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
      }

      // 2. 为到达起飞时刻的新词精确测量其实际 DOM 坐标，生成从砂丘飞向该词位置的粒子束
      if (!still && tokens.length > 0) {
        let hostRect: DOMRect | null = null;
        const base = h - 5;
        const maxH = Math.min(62, Math.max(42, h * 0.5));
        const mw = moundWidth();
        const c = moundCentre(t);
        const v = variantRef.current;

        for (let i = 0; i < tokens.length; i += 1) {
          const tok = tokens[i];
          if (spawnedIdsRef.current.has(tok.id) || t < tok.spawnTime) continue;
          const el = wordRefs.current[i];
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;

          spawnedIdsRef.current.add(tok.id);
          if (!hostRect) hostRect = host.getBoundingClientRect();
          const tx = r.left - hostRect.left;
          const ty = r.top - hostRect.top + r.height / 2;
          const count = Math.min(28, 12 + Math.round(tok.text.length * 4));

          for (let k = 0; k < count; k += 1) {
            const sx = c + (Math.random() - 0.5) * mw * 0.16;
            const sy =
              base -
              Math.max(0.28, e.env) * maxH * shape(sx, t, false, e.micLevel) +
              4;
            const x1 = tx + Math.random() * r.width;
            const y1 = ty + (Math.random() - 0.5) * r.height * 0.7;
            e.particles.push({
              born: tok.spawnTime + Math.random() * 0.22,
              dur: 0.4 + Math.random() * 0.2,
              x0: sx,
              y0: sy,
              cx: (sx + x1) / 2 + (Math.random() - 0.3) * 48,
              cy: Math.min(sy, y1) - 6 - Math.random() * 24,
              x1,
              y1,
              size:
                v === 'glyph'
                  ? 1.5 + Math.random() * 1.1
                  : 0.9 + Math.random() * 0.8,
            });
          }
        }
      }

      if (e.env < 0.005 && e.particles.length === 0) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        return;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const dark = isDarkRef.current;
      const col = dark ? '244,244,244' : '0,162,156';
      const env = e.env;
      const base = h - 5;
      const mw = moundWidth();
      const maxH = Math.min(62, Math.max(42, h * 0.5));
      const v = variantRef.current;

      // 3. 绘制中央聚焦的高性能字符砂丘（零 CPU blur 重绘，60fps 丝滑）
      if (env > 0.008) {
        const c = still ? w * 0.5 : moundCentre(t);
        if (v === 'glyph') {
          const cw = 5.4;
          const rh = 7.8;
          const cols = Math.floor(mw / cw);
          const x0 = (w - cols * cw) / 2;
          const rows = 9;
          if (e.chars.length !== cols * rows) {
            e.chars = new Array(cols * rows).fill('');
          }
          ctx.font =
            '500 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const tickSlot = Math.floor(t * 12);
          const floatSlot = Math.floor(t * 9);

          for (let ci = 0; ci < cols; ci += 1) {
            const x = x0 + (ci + 0.5) * cw;
            if (Math.abs(x - c) > mw * 0.37) continue;
            const hp = env * maxH * shape(x, t, still, e.micLevel);
            const floor = env * Math.exp(-(((x - c) / (mw * 0.33)) ** 8));
            for (let r = 0; r < rows; r += 1) {
              const yc = r * rh + rh / 2;
              const d = hp - yc;
              let lv =
                d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.3) : -1;
              if (r === 0 && floor > 0.2) {
                lv = Math.max(lv, 0.18 + 0.3 * floor);
              }
              let alpha: number;
              if (lv < 0) {
                if (d < -13 || still) continue;
                const idx = ci * rows + r;
                const seed =
                  Math.sin(idx * 12.9898 + floatSlot * 78.233) * 43758.5453;
                if (seed - Math.floor(seed) > 0.1 * env) continue;
                lv = 0.05;
                alpha = 0.32 * env;
              } else {
                const n = still ? 0.7 : hn(ci, r, tickSlot);
                if (r > 0 && n < 0.1 * (1 - lv)) continue;
                lv = clamp01(lv * (0.75 + 0.4 * n));
                alpha = (0.24 + 0.76 * lv) * Math.min(1, env * 3);
              }
              const idx = ci * rows + r;
              if (!e.chars[idx] || (!still && Math.random() < 0.28)) {
                e.chars[idx] = pickChar(lv);
              }
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
              ctx.fillText(e.chars[idx], x, base - yc + 1);
            }
          }
        } else {
          const pitch = 5.0;
          const cols = Math.floor(mw / pitch);
          const x0 = (w - cols * pitch) / 2;
          const rows = 13;
          const tickSlot = Math.floor(t * 12);
          for (let ci = 0; ci < cols; ci += 1) {
            const x = x0 + (ci + 0.5) * pitch;
            if (Math.abs(x - c) > mw * 0.37) continue;
            const hp = env * maxH * shape(x, t, still, e.micLevel);
            const floor = env * Math.exp(-(((x - c) / (mw * 0.33)) ** 8));
            for (let r = 0; r < rows; r += 1) {
              const yc = r * pitch + pitch / 2;
              const d = hp - yc;
              let lv =
                d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.12) : -1;
              if (r === 0 && floor > 0.2) {
                lv = Math.max(
                  lv,
                  0.1 + 0.35 * floor * (0.6 + 0.4 * Math.sin(ci * 1.7 + t * 6)),
                );
              }
              if (lv < 0) continue;
              const n = still ? 0.7 : hn(ci, r, tickSlot);
              if (r > 0 && n < 0.34 * (1 - lv)) continue;
              const q = clamp01(lv * (0.3 + 0.95 * n));
              const rad = 0.45 + 1.7 * q ** 1.25;
              const alpha = (0.3 + 0.7 * q) * Math.min(1, env * 3);
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(x, base - yc + 1, rad, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      // 4. 绘制飞向每个实际词语位置的发光粒子与拖尾
      if (!still && e.particles.length > 0) {
        const at = (p: Particle, u: number) => {
          const q = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
          const a = 1 - q;
          return [
            a * a * p.x0 + 2 * a * q * p.cx + q * q * p.x1,
            a * a * p.y0 + 2 * a * q * p.cy + q * q * p.y1,
          ];
        };
        const keep: Particle[] = [];
        for (const p of e.particles) {
          const age = t - p.born;
          if (age < 0) {
            keep.push(p);
            continue;
          }
          const u = age / p.dur;
          if (u > 1.45) continue;
          keep.push(p);
          const fade = u <= 1 ? 1 : 1 - (u - 1) / 0.45;
          const [x, y] = at(p, Math.min(1, u));
          const jx = u > 1 ? (Math.random() - 0.5) * 1.6 : 0;
          const jy = u > 1 ? (Math.random() - 0.5) * 1.6 : 0;
          if (u > 0.04 && u < 1) {
            const [bx, by] = at(p, Math.max(0, u - 0.07));
            ctx.strokeStyle = `rgba(${col},${(0.36 * fade).toFixed(3)})`;
            ctx.lineWidth = p.size * 0.7;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(x, y);
            ctx.stroke();
          }
          ctx.fillStyle = `rgba(${col},${(0.95 * fade).toFixed(3)})`;
          if (v === 'glyph') {
            ctx.fillRect(
              x + jx - p.size / 2,
              y + jy - p.size / 2,
              p.size,
              p.size,
            );
          } else {
            ctx.beginPath();
            ctx.arc(x + jx, y + jy, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        e.particles = keep;
      }
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mq.removeEventListener?.('change', onMq);
    };
  }, [hostRef]);

  const live = phase === 'listening' || phase === 'thinking';
  const statusRef = useRef('0:00');
  if (phase === 'thinking') {
    statusRef.current = 'thinking';
  } else if (phase === 'listening') {
    const mins = Math.floor(seconds / 60);
    const secs = String(seconds % 60).padStart(2, '0');
    statusRef.current = `${mins}:${secs}`;
  }

  return {
    phase,
    live,
    overlayVisible,
    basePrefix,
    wordTokens,
    wordRefs,
    status: statusRef.current,
    canvasRef,
    toggle,
    stop,
  };
}
