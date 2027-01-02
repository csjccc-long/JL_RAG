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

const hn = (a: number, b: number, c: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
};
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

const TIER_FAINT = ".,:;~-=+'";
const TIER_LOW = '()/|1?ijltfrxvnuczj';
const TIER_MID = 'JUYXCLQ0Zmwqpdbkhao';
const TIER_HIGH = '*#%&8$BMW@';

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

type SpeechRecognitionCtor = new () => {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/**
 * 将浏览器录制的 webm/ogg 音频 Blob 在客户端原生解码并重采样为 16kHz 单声道 16-bit PCM WAV，
 * 兼容豆包（火山方舟）、OpenAI Whisper、阿里云百炼、FunASR 等全部语音识别接口。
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

  const targetSampleRate = 16000;
  const frameCount = Math.max(
    1,
    Math.ceil(audioBuffer.duration * targetSampleRate),
  );
  const offlineCtx = new OfflineAudioContext(1, frameCount, targetSampleRate);
  const source = offlineCtx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(offlineCtx.destination);
  source.start(0);
  const rendered = await offlineCtx.startRendering();
  const pcm = rendered.getChannelData(0);

  const dataByteLength = pcm.length * 2;
  const wavBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuffer);
  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(
      offset,
      sample < 0 ? sample * 0x8000 : sample * 0x7fff,
      true,
    );
    offset += 2;
  }

  return new Blob([wavBuffer], { type: 'audio/wav' });
}

function tokenizeStreamChunks(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const tokens: string[] = [];
  const regex = /[A-Za-z0-9_.'-]+|[\u4e00-\u9fa5]{1,2}|[^\s]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(trimmed)) !== null) {
    tokens.push(m[0]);
  }
  return tokens.length > 0 ? tokens : [trimmed];
}

export interface UseInlineVoiceDictationOptions {
  /** 输入框当前文本，用于在已有文本后流式追加 */
  currentValue: string;
  /** 实时流式写入输入框 */
  onStreamText: (nextFullText: string) => void;
  /** 承载字符砂丘 Canvas 的输入框容器 ref */
  hostRef: RefObject<HTMLElement | null>;
  /** 输入框 textarea ref，用于定位粒子飞向目标坐标 */
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  variant?: GlyphMoundVariant;
}

/**
 * 内嵌于聊天输入框的流式字符砂丘语音引擎：
 * - 录音期间：直接在输入框底部渲染字符砂丘声波（实时响应麦克风音量），
 *   同时通过 Web Speech API 毫秒级流式上屏，每吐出新词便从砂丘剥离发光粒子飞向文字；
 * - 停止录音后：将真实录音转为 16kHz PCM WAV 发往后端豆包/ASR 做高精度校对，
 *   期间砂丘沉降为低吟闪烁（thinking），结果返回后以流式打字 + 粒子飞入优雅落定。
 */
export function useInlineVoiceDictation({
  currentValue,
  onStreamText,
  hostRef,
  textareaRef,
  variant = 'glyph',
}: UseInlineVoiceDictationOptions) {
  const isDark = useIsDarkTheme();
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [seconds, setSeconds] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentValueRef = useRef(currentValue);
  currentValueRef.current = currentValue;
  const onStreamTextRef = useRef(onStreamText);
  onStreamTextRef.current = onStreamText;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const variantRef = useRef(variant);
  variantRef.current = variant;

  const basePrefixRef = useRef('');
  const liveRecognizedRef = useRef('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const recognitionRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(
    null,
  );
  const chunksRef = useRef<Blob[]>([]);
  const streamTimersRef = useRef<number[]>([]);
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

  /** 从字符砂丘顶部剥离一束发光粒子，沿贝塞尔弧线飞向输入框文字区域 */
  const emitParticlesToTextarea = useCallback(
    (burstCount = 16) => {
      if (eng.current.reduced) return;
      const host = hostRef.current;
      const ta = textareaRef.current;
      if (!host) return;
      const hr = host.getBoundingClientRect();
      const tr = ta ? ta.getBoundingClientRect() : hr;
      const w = hr.width;
      const h = hr.height;
      if (w <= 0 || h <= 0) return;

      const t = eng.current.clock;
      const base = h - 6;
      const center = w * (0.52 + 0.03 * Math.sin(t * 0.9));
      const targetLeft = Math.max(14, tr.left - hr.left + 8);
      const targetWidth = Math.max(60, Math.min(tr.width - 24, w * 0.72));
      const targetY = Math.max(18, tr.top - hr.top + 18);
      const isGlyph = variantRef.current === 'glyph';

      for (let k = 0; k < burstCount; k += 1) {
        const sx = center + (Math.random() - 0.5) * w * 0.2;
        const sy = base - Math.max(16, eng.current.env * 52) + Math.random() * 14;
        const x1 = targetLeft + Math.random() * targetWidth;
        const y1 = targetY + (Math.random() - 0.5) * 18;
        eng.current.particles.push({
          born: t + Math.random() * 0.16,
          dur: 0.36 + Math.random() * 0.2,
          x0: sx,
          y0: sy,
          cx: (sx + x1) / 2 + (Math.random() - 0.3) * 44,
          cy: Math.min(sy, y1) - 8 - Math.random() * 24,
          x1,
          y1,
          size: isGlyph ? 1.5 + Math.random() * 1.1 : 1 + Math.random() * 0.8,
        });
      }
    },
    [hostRef, textareaRef],
  );

  const clearStreamTimers = useCallback(() => {
    streamTimersRef.current.forEach((id) => window.clearTimeout(id));
    streamTimersRef.current = [];
  }, []);

  const cleanupMedia = useCallback(() => {
    try {
      if (recognitionRef.current) {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      }
    } catch {
      // ignore
    }
    recognitionRef.current = null;

    try {
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    mediaRecorderRef.current = null;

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

  const joinPrefixAndSpeech = (prefix: string, speech: string) => {
    const cleanSpeech = speech.trim();
    if (!prefix) return cleanSpeech;
    if (!cleanSpeech) return prefix;
    const needsSpace =
      /[A-Za-z0-9]$/.test(prefix) && /^[A-Za-z0-9]/.test(cleanSpeech);
    return needsSpace ? `${prefix} ${cleanSpeech}` : `${prefix}${cleanSpeech}`;
  };

  /** 将最终转写文本以逐词流式 + 粒子飞入方式写入输入框 */
  const streamTextIntoInput = useCallback(
    (finalText: string) => {
      clearStreamTimers();
      const prefix = basePrefixRef.current;
      const tokens = tokenizeStreamChunks(finalText);
      const isCjk = /[\u4e00-\u9fa5]/.test(finalText);
      const stepMs = Math.max(24, Math.min(65, Math.round(520 / Math.max(1, tokens.length))));
      let built = '';

      tokens.forEach((tok, idx) => {
        const timerId = window.setTimeout(() => {
          if (unmountedRef.current) return;
          built = isCjk ? `${built}${tok}` : built ? `${built} ${tok}` : tok;
          const nextVal =
            idx === tokens.length - 1
              ? joinPrefixAndSpeech(prefix, finalText)
              : joinPrefixAndSpeech(prefix, built);
          onStreamTextRef.current(nextVal);
          emitParticlesToTextarea(Math.min(14, 6 + tok.length * 2));
        }, idx * stepMs);
        streamTimersRef.current.push(timerId);
      });
    },
    [clearStreamTimers, emitParticlesToTextarea],
  );

  const uploadAndTranscribe = useCallback(
    async (rawBlob: Blob) => {
      if (unmountedRef.current) return;
      setVoicePhase('thinking');

      try {
        let uploadBlob: Blob = rawBlob;
        let fileName = 'recording.webm';
        let mimeType = rawBlob.type || 'audio/webm';

        try {
          uploadBlob = await convertBlobToWav16k(rawBlob);
          fileName = 'recording.wav';
          mimeType = 'audio/wav';
        } catch (convertErr) {
          console.warn('WAV conversion fallback:', convertErr);
        }

        const audioFile = new File([uploadBlob], fileName, { type: mimeType });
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
        if (unmountedRef.current) return;

        if (code === 0 && data && data.text) {
          const text = String(data.text).trim();
          if (text.startsWith('**ERROR**')) {
            if (!liveRecognizedRef.current.trim()) {
              message.error(text.replace(/^\*\*ERROR\*\*:\s*/, ''));
            }
          } else if (text) {
            if (liveRecognizedRef.current.trim()) {
              // 已有实时流式文字时，平滑校准为豆包高精度文本并补一束粒子
              onStreamTextRef.current(
                joinPrefixAndSpeech(basePrefixRef.current, text),
              );
              emitParticlesToTextarea(18);
            } else {
              // 浏览器未触发实时流式时，逐词流式粒子飞入输入框
              streamTextIntoInput(text);
            }
          }
        } else if (!liveRecognizedRef.current.trim() && errMsg) {
          message.error(errMsg);
        }
      } catch (error) {
        console.error('Failed to transcribe audio:', error);
        if (!unmountedRef.current && !liveRecognizedRef.current.trim()) {
          message.error('语音识别请求失败');
        }
      } finally {
        if (!unmountedRef.current) {
          setVoicePhase('idle');
        }
      }
    },
    [emitParticlesToTextarea, setVoicePhase, streamTextIntoInput],
  );

  const start = useCallback(async () => {
    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      message.error('当前浏览器不支持麦克风录音');
      return;
    }

    clearStreamTimers();
    cleanupMedia();
    basePrefixRef.current = currentValueRef.current.trimEnd();
    liveRecognizedRef.current = '';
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
      if (AudioCtx) {
        const audioCtx = new AudioCtx();
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;
        const src = audioCtx.createMediaStreamSource(stream);
        src.connect(analyser);
        audioCtxRef.current = audioCtx;
        analyserRef.current = analyser;
        freqDataRef.current = new Uint8Array(analyser.frequencyBinCount);
      }

      // 通道 A：启动浏览器原生流式语音识别（边说边流式出字 + 粒子飞向文字）
      const RecCtor = getSpeechRecognitionCtor();
      if (RecCtor) {
        try {
          const rec = new RecCtor();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang =
            typeof navigator !== 'undefined' && navigator.language
              ? navigator.language
              : 'zh-CN';
          rec.onresult = (ev: any) => {
            if (unmountedRef.current || eng.current.phase !== 'listening') {
              return;
            }
            let combined = '';
            for (let i = 0; i < ev.results.length; i += 1) {
              combined += ev.results[i][0]?.transcript || '';
            }
            const trimmed = combined.trim();
            if (trimmed && trimmed !== liveRecognizedRef.current) {
              liveRecognizedRef.current = trimmed;
              onStreamTextRef.current(
                joinPrefixAndSpeech(basePrefixRef.current, trimmed),
              );
              emitParticlesToTextarea(12);
            }
          };
          rec.onerror = () => {
            // 浏览器流式识别不可用时静默降级到后端豆包 ASR
          };
          rec.start();
          recognitionRef.current = rec;
        } catch {
          recognitionRef.current = null;
        }
      }

      // 通道 B：并行录制真实音频供停止后豆包/ASR 高精度校对
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        const recorded = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        cleanupMedia();
        if (recorded.size > 0) {
          void uploadAndTranscribe(recorded);
        } else {
          setVoicePhase('idle');
        }
      };

      recorder.start();
      setVoicePhase('listening');
    } catch (err) {
      console.error('Microphone access denied:', err);
      message.error('无法访问麦克风，请检查浏览器权限');
      cleanupMedia();
      setVoicePhase('idle');
    }
  }, [
    cleanupMedia,
    clearStreamTimers,
    emitParticlesToTextarea,
    setVoicePhase,
    uploadAndTranscribe,
  ]);

  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupMedia();
      setVoicePhase('idle');
    }
  }, [cleanupMedia, setVoicePhase]);

  const toggle = useCallback(() => {
    if (phase === 'listening') {
      stop();
      return;
    }
    if (phase === 'thinking') return;
    void start();
  }, [phase, start, stop]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearStreamTimers();
      cleanupMedia();
    };
  }, [cleanupMedia, clearStreamTimers]);

  // 内嵌字符砂丘 + 粒子流 Canvas 60fps 渲染引擎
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
      dpr = Math.min(window.devicePixelRatio || 1, 2.5);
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

    const moundCentre = (t: number) =>
      w * (0.5 + 0.035 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 2.3 + 1));

    const shape = (x: number, t: number, still: boolean, micBoost: number) => {
      const c = still ? w * 0.5 : moundCentre(t);
      const dx = Math.abs(x - c) / (w * 0.34);
      const tri = dx < 1 ? (1 - dx) ** 1.15 : 0;
      const gau = Math.exp(-(((x - c) / (w * 0.16)) ** 2));
      const so = still ? w * 0.08 : w * 0.1 * Math.sin(t * 1.3 + 1);
      const sec = 0.3 * Math.exp(-(((x - c - so) / (w * 0.06)) ** 2));
      const so2 = still ? -w * 0.12 : -w * 0.14 * Math.sin(t * 0.7 + 2);
      const third = still
        ? 0
        : 0.22 *
          Math.max(0, Math.sin(t * 1.9)) *
          Math.exp(-(((x - c - so2) / (w * 0.05)) ** 2));
      const synth = still
        ? 1
        : 0.62 +
          0.22 *
            (0.5 + 0.5 * Math.sin(t * 8.3)) *
            (0.5 + 0.5 * Math.sin(t * 2.9 + 1)) +
          0.08 * Math.sin(t * 11.3 + x * 0.035);
      const loud = still ? 1 : synth * (0.72 + micBoost * 0.92);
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
        const bins = Math.min(arr.length, 32);
        for (let i = 0; i < bins; i += 1) sum += arr[i];
        rawMic = Math.min(1, sum / (bins * 86));
      }
      e.micLevel += (rawMic - e.micLevel) * (1 - Math.exp(-dt * 12));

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
        e.phase === 'listening' ? 1 : e.phase === 'thinking' ? 0.26 : 0;
      const envRate =
        e.phase === 'listening' ? 3.8 : e.phase === 'thinking' ? 2.6 : 4.6;
      e.env += (envTarget - e.env) * (1 - Math.exp(-dt * envRate));

      if (e.env < 0.005 && e.particles.length === 0) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        return;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const dark = isDarkRef.current;
      const col = dark ? '244,244,244' : '0,168,160';
      const still = e.reduced;
      const env = e.env;
      const base = h - 4;
      const maxH = Math.min(64, Math.max(40, h * 0.54));
      const v = variantRef.current;

      if (env > 0.008) {
        if (v === 'glyph') {
          const cw = 5.4;
          const rh = 7.8;
          const cols = Math.floor((w - 16) / cw);
          const x0 = (w - cols * cw) / 2;
          const rows = 10;
          if (e.chars.length !== cols * rows) {
            e.chars = new Array(cols * rows).fill('');
          }
          ctx.font =
            '500 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const c = still ? w * 0.5 : moundCentre(t);
          for (let ci = 0; ci < cols; ci += 1) {
            const x = x0 + (ci + 0.5) * cw;
            const hp = env * maxH * shape(x, t, still, e.micLevel);
            const floor = env * Math.exp(-(((x - c) / (w * 0.34)) ** 8));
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
                if (d < -14 || still || Math.abs(x - c) > w * 0.35) continue;
                const idx = ci * rows + r;
                const seed =
                  Math.sin(idx * 12.9898 + Math.floor(t * 9) * 78.233) *
                  43758.5453;
                if (seed - Math.floor(seed) > 0.1 * env) continue;
                lv = 0.05;
                alpha = 0.32 * env;
              } else {
                const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12));
                if (r > 0 && n < 0.1 * (1 - lv)) continue;
                lv = clamp01(lv * (0.75 + 0.4 * n));
                alpha = (0.24 + 0.76 * lv) * Math.min(1, env * 3);
              }
              const idx = ci * rows + r;
              if (!e.chars[idx] || (!still && Math.random() < 0.32)) {
                e.chars[idx] = pickChar(lv);
              }
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
              ctx.fillText(e.chars[idx], x, base - yc + 1);
            }
          }
        } else {
          const pitch = 5.0;
          const cols = Math.floor((w - 16) / pitch);
          const x0 = (w - cols * pitch) / 2;
          const rows = 14;
          const c = still ? w * 0.5 : moundCentre(t);
          for (let ci = 0; ci < cols; ci += 1) {
            const x = x0 + (ci + 0.5) * pitch;
            const hp = env * maxH * shape(x, t, still, e.micLevel);
            const floor = env * Math.exp(-(((x - c) / (w * 0.34)) ** 8));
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
              let rad: number;
              let alpha: number;
              if (lv < 0) {
                if (d < -10 || still || Math.abs(x - c) > w * 0.35) continue;
                const seed =
                  Math.sin(
                    (ci * rows + r) * 12.9898 + Math.floor(t * 9) * 78.233,
                  ) * 43758.5453;
                if (seed - Math.floor(seed) > 0.12 * env) continue;
                rad = 0.5;
                alpha = 0.35 * env;
              } else {
                const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12));
                if (r > 0 && n < 0.34 * (1 - lv)) continue;
                const q = clamp01(lv * (0.3 + 0.95 * n));
                rad = 0.45 + 1.7 * q ** 1.25;
                alpha = (0.3 + 0.7 * q) * Math.min(1, env * 3);
              }
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(x, base - yc + 1, rad, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      // 发光粒子流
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
            const g = ctx.createLinearGradient(bx, by, x, y);
            g.addColorStop(0, `rgba(${col},0)`);
            g.addColorStop(1, `rgba(${col},${(0.42 * fade).toFixed(3)})`);
            ctx.strokeStyle = g;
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

      // 辉光叠加层
      if ('filter' in ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
        ctx.globalAlpha = dark ? 0.68 : 0.25;
        ctx.filter = `blur(${(2.6 * dpr).toFixed(1)}px)`;
        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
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
    status: statusRef.current,
    canvasRef,
    toggle,
    stop,
  };
}
