import { Authorization } from '@/constants/authorization';
import api from '@/utils/api';
import { getAuthorization } from '@/utils/authorization-util';
import { X } from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import message from './message';

export type GlyphMoundVariant = 'glyph' | 'dots';

export interface GlyphMoundVoiceInputProps {
  variant?: GlyphMoundVariant;
  placeholder?: string;
  listeningLabel?: string;
  /** 打开面板时自动开始录音 */
  autoStart?: boolean;
  className?: string;
  onTranscript?: (text: string) => void;
  onClose?: () => void;
}

type Phase = 'idle' | 'listening' | 'thinking' | 'done';

const hn = (a: number, b: number, c: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
};
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};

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
  word: number;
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
 * 将中英文混合转写文本拆分为适合逐块粒子飞入的视觉词段
 */
function tokenizeTranscript(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const hasSpaces = /\s/.test(trimmed);
  if (hasSpaces && !/[\u4e00-\u9fa5]/.test(trimmed)) {
    return trimmed.split(/[ \t\r\n]+/).filter(Boolean);
  }
  const tokens: string[] = [];
  const regex = /[A-Za-z0-9_.'-]+|[\u4e00-\u9fa5]{1,3}|[^\s]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(trimmed)) !== null) {
    tokens.push(match[0]);
  }
  return tokens.length > 0 ? tokens : [trimmed];
}

/**
 * 将浏览器录制的 webm/ogg 等音频 Blob 在客户端原生解码并重采样为 16kHz 单声道 16-bit PCM WAV，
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

export default function GlyphMoundVoiceInput({
  variant = 'glyph',
  placeholder = '点击按钮开始语音输入',
  listeningLabel = '正在聆听…',
  autoStart = true,
  className = '',
  onTranscript,
  onClose,
}: GlyphMoundVoiceInputProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [transcript, setTranscript] = useState('');

  const words = useMemo(() => tokenizeTranscript(transcript), [transcript]);
  const isCjk = useMemo(() => /[\u4e00-\u9fa5]/.test(transcript), [transcript]);

  const cardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // 真实录音与音频分析 refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const autoCloseTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  // 渲染引擎状态（放在 ref 里避免 rAF 触发重渲染）
  const eng = useRef({
    clock: 0,
    phase: 'idle' as Phase,
    phaseAt: 0,
    listenStart: 0,
    doneAt: 0,
    env: 0,
    micLevel: 0,
    chars: [] as string[],
    particles: [] as Particle[],
    spawned: 0,
    spawns: [] as number[],
    reduced: false,
  });

  const propsRef = useRef({ variant, words, onTranscript, onClose });
  propsRef.current = { variant, words, onTranscript, onClose };

  const setEnginePhase = useCallback((next: Phase) => {
    const e = eng.current;
    e.phase = next;
    e.phaseAt = e.clock;
    if (next === 'listening') {
      e.listenStart = e.clock;
      e.particles = [];
      e.spawned = 0;
      e.spawns = [];
    } else if (next === 'done') {
      e.doneAt = e.clock;
    }
    setPhase(next);
  }, []);

  const cleanupMedia = useCallback(() => {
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

  const uploadAndTranscribe = useCallback(
    async (rawBlob: Blob) => {
      if (unmountedRef.current) return;
      setEnginePhase('thinking');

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
            message.error(text.replace(/^\*\*ERROR\*\*:\s*/, ''));
            setEnginePhase('idle');
            return;
          }
          if (!text) {
            message.warning('未识别到有效语音内容');
            setEnginePhase('idle');
            return;
          }
          setTranscript(text);
          const toks = tokenizeTranscript(text);
          const nowClock = eng.current.clock;
          const step = Math.min(0.09, 0.7 / Math.max(1, toks.length));
          eng.current.spawns = toks.map((_, idx) => nowClock + 0.04 + idx * step);
          eng.current.spawned = 0;
          eng.current.particles = [];
          setEnginePhase('done');
          propsRef.current.onTranscript?.(text);

          // 粒子落定展示完毕后优雅自动收起浮层
          const settleMs = Math.round((toks.length * step + 1.45) * 1000);
          if (autoCloseTimerRef.current) {
            window.clearTimeout(autoCloseTimerRef.current);
          }
          autoCloseTimerRef.current = window.setTimeout(() => {
            if (!unmountedRef.current) {
              propsRef.current.onClose?.();
            }
          }, settleMs);
        } else {
          message.error(errMsg || '语音识别失败，请重试');
          setEnginePhase('idle');
        }
      } catch (error) {
        console.error('Failed to process audio:', error);
        if (!unmountedRef.current) {
          message.error('语音识别请求失败');
          setEnginePhase('idle');
        }
      }
    },
    [setEnginePhase],
  );

  const startRecording = useCallback(async () => {
    if (
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      message.error('当前浏览器不支持麦克风录音');
      return;
    }
    if (autoCloseTimerRef.current) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    cleanupMedia();
    setTranscript('');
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
          setEnginePhase('idle');
        }
      };

      recorder.start();
      setEnginePhase('listening');
    } catch (err) {
      console.error('Microphone access denied:', err);
      message.error('无法访问麦克风，请检查浏览器权限');
      cleanupMedia();
      setEnginePhase('idle');
    }
  }, [cleanupMedia, setEnginePhase, uploadAndTranscribe]);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupMedia();
      setEnginePhase('idle');
    }
  }, [cleanupMedia, setEnginePhase]);

  const onPress = () => {
    if (phase === 'listening') {
      stopRecording();
      return;
    }
    if (phase === 'thinking') return;
    void startRecording();
  };

  useEffect(() => {
    unmountedRef.current = false;
    if (autoStart) {
      void startRecording();
    }
    return () => {
      unmountedRef.current = true;
      if (autoCloseTimerRef.current) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
      cleanupMedia();
    };
  }, [autoStart, cleanupMedia, startRecording]);

  // 主 Canvas 60fps 渲染引擎（字符砂丘 + 真实麦克风音量响应 + 粒子剥离飞向文字 + 辉光叠加）
  useEffect(() => {
    const card = cardRef.current;
    const canvas = canvasRef.current;
    if (!card || !canvas) return;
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
      const r = card.getBoundingClientRect();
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
    ro.observe(card);

    let raf = 0;
    let last = performance.now();
    let prevSecs = -1;

    const moundCentre = (t: number) =>
      w * (0.52 + 0.035 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 2.3 + 1));

    const shape = (x: number, t: number, still: boolean, micBoost: number) => {
      const c = still ? w * 0.52 : moundCentre(t);
      const dx = Math.abs(x - c) / (w * 0.34);
      const tri = dx < 1 ? (1 - dx) ** 1.15 : 0;
      const gau = Math.exp(-(((x - c) / (w * 0.15)) ** 2));
      const so = still ? w * 0.08 : w * 0.1 * Math.sin(t * 1.3 + 1);
      const sec = 0.3 * Math.exp(-(((x - c - so) / (w * 0.06)) ** 2));
      const so2 = still ? -w * 0.12 : -w * 0.14 * Math.sin(t * 0.7 + 2);
      const third = still
        ? 0
        : 0.22 *
          Math.max(0, Math.sin(t * 1.9)) *
          Math.exp(-(((x - c - so2) / (w * 0.05)) ** 2));
      const syntheticLoud = still
        ? 1
        : 0.62 +
          0.22 *
            (0.5 + 0.5 * Math.sin(t * 8.3)) *
            (0.5 + 0.5 * Math.sin(t * 2.9 + 1)) +
          0.08 * Math.sin(t * 11.3 + x * 0.035);
      const loud = still ? 1 : syntheticLoud * (0.72 + micBoost * 0.85);
      return ((0.6 * tri + 0.4 * gau + sec + third) / 1.05) * loud;
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (document.hidden || w === 0) return;
      e.clock += dt;
      const t = e.clock;

      // 采样真实麦克风能量，平滑滤波驱动字符砂丘起伏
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
        rawMic = Math.min(1, sum / (bins * 90));
      }
      e.micLevel += (rawMic - e.micLevel) * (1 - Math.exp(-dt * 12));

      // 更新计时器秒数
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

      // 目标砂丘包络高度：聆听时饱满涌起（1.0）、思考时低吟闪烁（0.28）、完成后渐隐（0）
      const envTarget =
        e.phase === 'listening'
          ? 1
          : e.phase === 'thinking'
            ? 0.28
            : 0;
      const envRate = e.phase === 'listening' ? 3.8 : e.phase === 'thinking' ? 2.6 : 4.2;
      e.env += (envTarget - e.env) * (1 - Math.exp(-dt * envRate));

      const { words: ws, variant: v } = propsRef.current;
      const reduced = e.reduced;

      // ---- DOM: 落地文字逐词聚焦淡入 ----
      for (let i = 0; i < ws.length; i += 1) {
        const el = wordRefs.current[i];
        if (!el) continue;
        if (e.phase !== 'done') {
          el.style.opacity = '0';
          continue;
        }
        const sp = e.spawns[i] ?? e.doneAt;
        const land = sp + (reduced ? 0 : 0.44);
        const p = clamp01((t - land + 0.1) / 0.42);
        const op = reduced ? smooth(p * 2) : p <= 0 ? 0 : 0.3 + 0.7 * smooth(p);
        const blur = reduced ? 0 : 7 * (1 - smooth(p));
        el.style.opacity = op.toFixed(3);
        el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
      }

      // ---- Canvas 绘制 ----
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const env = e.env;
      const col = '244,244,244';
      const still = reduced;
      const base = h - 6;

      if (env > 0.008) {
        if (v === 'glyph') {
          const cw = 5.0;
          const rh = 7.6;
          const cols = Math.floor((w - 8) / cw);
          const x0 = (w - cols * cw) / 2;
          const rows = 12;
          if (e.chars.length !== cols * rows) {
            e.chars = new Array(cols * rows).fill('');
          }
          ctx.font =
            '500 7.8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const c = still ? w * 0.52 : moundCentre(t);
          for (let ci = 0; ci < cols; ci += 1) {
            const x = x0 + (ci + 0.5) * cw;
            const hp = env * 62 * shape(x, t, still, e.micLevel);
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
                alpha = (0.22 + 0.78 * lv) * Math.min(1, env * 3);
              }
              const idx = ci * rows + r;
              if (!e.chars[idx] || (!still && Math.random() < 0.32)) {
                e.chars[idx] = pickChar(lv);
              }
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
              ctx.fillText(e.chars[idx], x, base - yc + 2);
            }
          }
        } else {
          const pitch = 4.8;
          const cols = Math.floor((w - 8) / pitch);
          const x0 = (w - cols * pitch) / 2;
          const rows = 18;
          const c = still ? w * 0.52 : moundCentre(t);
          for (let ci = 0; ci < cols; ci += 1) {
            const x = x0 + (ci + 0.5) * pitch;
            const hp = env * 62 * shape(x, t, still, e.micLevel);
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
                rad = 0.45 + 1.75 * q ** 1.25;
                alpha = (0.3 + 0.7 * q) * Math.min(1, env * 3);
              }
              ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(x, base - yc + 2, rad, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      // ---- 粒子从字符砂丘剥离并飞向真实转写出的词语 ----
      if (!reduced && e.phase === 'done') {
        while (e.spawned < ws.length && t >= (e.spawns[e.spawned] ?? Infinity)) {
          const i = e.spawned++;
          const el = wordRefs.current[i];
          if (!el) continue;
          const cr = card.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const tx = r.left - cr.left;
          const ty = r.top - cr.top + r.height / 2;
          const count = Math.min(24, 10 + Math.round(ws[i].length * 2));
          const c = moundCentre(t);
          for (let k = 0; k < count; k += 1) {
            const sx = c + (Math.random() - 0.5) * w * 0.16;
            const sy = base - Math.max(0.24, env) * 48 * shape(sx, t, false, 0.3) + 4;
            const x1 = tx + Math.random() * Math.max(8, r.width);
            const y1 = ty + (Math.random() - 0.5) * Math.max(8, r.height) * 0.7;
            e.particles.push({
              word: i,
              born: (e.spawns[i] ?? t) + Math.random() * 0.18,
              dur: 0.36 + Math.random() * 0.2,
              x0: sx,
              y0: sy,
              cx: (sx + x1) / 2 + (Math.random() - 0.3) * 46,
              cy: Math.min(sy, y1) - 6 - Math.random() * 24,
              x1,
              y1,
              size: v === 'glyph' ? 1.5 + Math.random() * 1.1 : 0.9 + Math.random() * 0.8,
            });
          }
        }
      }

      if (!reduced && e.particles.length > 0) {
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
            g.addColorStop(1, `rgba(${col},${(0.4 * fade).toFixed(3)})`);
            ctx.strokeStyle = g;
            ctx.lineWidth = p.size * 0.7;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(x, y);
            ctx.stroke();
          }
          ctx.fillStyle = `rgba(${col},${(0.95 * fade).toFixed(3)})`;
          if (v === 'glyph') {
            ctx.fillRect(x + jx - p.size / 2, y + jy - p.size / 2, p.size, p.size);
          } else {
            ctx.beginPath();
            ctx.arc(x + jx, y + jy, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        e.particles = keep;
      }

      // ---- 辉光叠加层 ----
      if ('filter' in ctx && (env > 0.008 || e.particles.length > 0)) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.7;
        ctx.filter = `blur(${(3 * dpr).toFixed(1)}px)`;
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
  }, []);

  const live = phase === 'listening' || phase === 'thinking';
  const statusRef = useRef('0:00');
  if (phase === 'thinking') {
    statusRef.current = 'thinking';
  } else if (phase === 'listening') {
    const mins = Math.floor(seconds / 60);
    const secs = String(seconds % 60).padStart(2, '0');
    statusRef.current = `${mins}:${secs}`;
  }
  const status = statusRef.current;
  const label =
    phase === 'listening'
      ? '停止录音并转写'
      : phase === 'thinking'
        ? '正在转写…'
        : '开始语音输入';

  const iconClass = (on: boolean) =>
    `absolute inset-0 grid place-items-center transition-[opacity,transform] motion-reduce:transition-none ${
      on
        ? 'opacity-100 scale-100 duration-200 delay-[120ms]'
        : 'opacity-0 scale-75 duration-[140ms] delay-0'
    }`;

  return (
    <div
      className={className}
      style={
        {
          '--color-background': '#0b0b0b',
          '--color-foreground': '#f4f4f4',
          '--color-muted-foreground': '#8a8a8a',
          colorScheme: 'dark',
        } as CSSProperties
      }
    >
      <div
        ref={cardRef}
        className="relative w-full overflow-hidden"
        style={{
          width: 420,
          maxWidth: 'calc(100vw - 24px)',
          height: 136,
          color: 'var(--color-foreground)',
          borderRadius: 22,
          background:
            'color-mix(in oklab, var(--color-foreground) 7%, var(--color-background))',
          boxShadow:
            'inset 0 1px 0 color-mix(in oklab, var(--color-foreground) 8%, transparent), 0 0 0 1px color-mix(in oklab, var(--color-foreground) 8%, transparent), 0 24px 48px -16px rgba(0, 0, 0, 0.62)',
        }}
      >
        <div
          className="absolute select-none"
          style={{
            left: 18,
            top: 15,
            right: 98,
            fontSize: 14,
            lineHeight: '19.5px',
            maxHeight: 78,
            overflow: 'hidden',
          }}
          aria-live="polite"
        >
          <span
            className="pointer-events-none absolute left-0 top-0 whitespace-nowrap transition-opacity duration-200"
            style={{
              color: 'var(--color-muted-foreground)',
              opacity: phase === 'idle' ? 1 : 0,
            }}
          >
            {placeholder}
          </span>
          <span
            className="pointer-events-none absolute left-0 top-0 whitespace-nowrap transition-opacity duration-200"
            style={{
              color: 'var(--color-muted-foreground)',
              opacity: phase === 'listening' || phase === 'thinking' ? 1 : 0,
            }}
          >
            {phase === 'thinking' ? '正在识别语音…' : listeningLabel}
          </span>
          <p
            className="relative m-0"
            style={{
              color:
                'color-mix(in oklab, var(--color-foreground) 92%, transparent)',
            }}
          >
            {words.map((wd, i) => (
              <Fragment key={`${i}-${wd}`}>
                <span
                  ref={(el) => {
                    wordRefs.current[i] = el;
                  }}
                  className="inline-block"
                  style={{ opacity: 0 }}
                >
                  {wd}
                </span>
                {!isCjk && i < words.length - 1 ? ' ' : null}
              </Fragment>
            ))}
          </p>
        </div>

        <canvas
          ref={canvasRef}
          aria-hidden
          className="pointer-events-none absolute left-0 top-0"
        />

        {/* 右上状态计时器 + 关闭按钮 */}
        <div
          className="absolute flex items-center gap-2"
          style={{ right: 14, top: 14, height: 20 }}
        >
          <div
            className={`flex items-center gap-[5px] transition-opacity duration-300 motion-reduce:transition-none ${
              live ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              color: 'var(--color-muted-foreground)',
              fontSize: 11,
              fontVariantNumeric: 'tabular-nums',
            }}
            aria-hidden={!live}
          >
            <span
              className={`block rounded-full ${
                status === 'thinking'
                  ? 'gmv-pulse motion-reduce:animate-none'
                  : ''
              }`}
              style={{
                background: 'var(--color-foreground)',
                width: 5,
                height: 5,
              }}
            />
            <span>{status}</span>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={() => {
                cleanupMedia();
                onClose();
              }}
              aria-label="关闭语音输入"
              className="grid size-5 place-items-center rounded-full text-neutral-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        {/* 右下三态圆形按钮（麦克风 / 停止 / 思考三点） */}
        <button
          ref={buttonRef}
          type="button"
          onClick={onPress}
          aria-label={label}
          className="absolute grid place-items-center rounded-full outline-none transition-[background-color,transform] duration-200 hover:brightness-110 active:scale-95 motion-reduce:transition-none"
          style={{
            right: 14,
            bottom: 20,
            width: 41,
            height: 41,
            background:
              'color-mix(in oklab, var(--color-foreground) 14%, var(--color-background))',
            color: 'var(--color-foreground)',
          }}
        >
          <span className={iconClass(!live)}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <rect x="9" y="2.5" width="6" height="12" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <path d="M12 18v3.5" />
            </svg>
          </span>
          <span className={iconClass(phase === 'listening')}>
            <span
              className="block"
              style={{
                background: 'var(--color-foreground)',
                width: 11,
                height: 11,
                borderRadius: 2.5,
              }}
            />
          </span>
          <span className={iconClass(phase === 'thinking')}>
            <span className="flex gap-[3px]">
              {[0, 1, 2].map((d) => (
                <span
                  key={d}
                  className="gmv-pulse block rounded-full"
                  style={{
                    background: 'var(--color-foreground)',
                    width: 3.5,
                    height: 3.5,
                    animationDelay: `${d * 0.16}s`,
                  }}
                />
              ))}
            </span>
          </span>
        </button>

        <style>{`
          @keyframes gmv-pulse { 0%, 100% { opacity: 1 } 50% { opacity: 0.3 } }
          .gmv-pulse { animation: gmv-pulse 1.1s ease-in-out infinite; }
          @media (prefers-reduced-motion: reduce) { .gmv-pulse { animation: none; } }
        `}</style>
      </div>
    </div>
  );
}
