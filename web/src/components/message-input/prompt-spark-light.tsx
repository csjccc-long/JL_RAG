import { useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';

const LIGHT_DURATION = 340;

const VERTEX = `#version 300 es
out vec2 uv;
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform float time;
uniform float power;
uniform vec3 accent;
out vec4 fragColor;

float grain(vec2 p) {
  return fract(52.982 * fract(dot(p, vec2(0.06711,0.00584))));
}

void main(){
  float t = time * 0.75;
  float x = uv.x;
  float y = uv.y;
  float edge = pow(abs(x * 2.0 - 1.0), 3.0);
  float z = y / (0.27 + edge * 0.5 + power * 0.10);
  float flute = fract(uv.x * 64.0 + y * (2.9 * x - 1.45)) - 0.5;
  float lens = flute / sqrt(0.35 - flute * flute);
  float a = x * 7.0 + 1.25 * sin(x * 3.2 + t) + 0.15 * lens;
  float v = z * 2.3 - a - 0.95 * sin(1.7 * a - t - z) + sin(t) * 2.2;
  float f = 0.5 + 0.5 * cos(v * 2.0);
  float shine = pow(f, 7.0) * (0.4 + 0.3 * cos(a + 1.6 * t));
  float light = 0.23 + f * 0.72 + shine + 0.085 * lens;
  light *= exp(-z * 1.72) * (1.4 + power * 0.84);
  float bloom = smoothstep(0.64, 2.1, light);
  vec3 c = mix(accent * vec3(0.58,0.32,0.9), accent, smoothstep(0.0,0.6,light));
  c = mix(c, vec3(0.88,0.82,1.0), bloom);
  float alpha = (1.0 - exp(-light * 1.35)) * (1.0 - smoothstep(0.18, 0.79, y));
  alpha *= 1.0 - 0.56 * smoothstep(0.055, 0.25, y);
  alpha += (grain(gl_FragCoord.xy)-0.5) * 0.12 * smoothstep(0.0,0.18,alpha);
  fragColor = vec4(c, clamp(alpha,0.0,1.0));
}`;

export interface PromptSparkLightProps {
  /** 是否处于思考等级拉满（Max/Ultra）状态 */
  active: boolean;
  /** 打字充能引用（外部每次输入将 chargeRef.current 推向 1，触发流光加速与提亮） */
  chargeRef: MutableRefObject<number>;
  /** 极光主色（默认读取项目 --accent-primary，或传入十六进制色如 #905bff） */
  sparkColor?: string;
  sparkBoost?: number;
}

const parseAccentRgb = (
  canvas: HTMLCanvasElement,
  sparkColor?: string,
): [number, number, number] => {
  if (sparkColor) {
    const hex = /^#?([0-9a-f]{6})$/i.exec(sparkColor.trim());
    if (hex) {
      return [
        parseInt(hex[1].slice(0, 2), 16),
        parseInt(hex[1].slice(2, 4), 16),
        parseInt(hex[1].slice(4, 6), 16),
      ];
    }
  }
  const rgb = getComputedStyle(canvas)
    .color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : [144, 91, 255];
};

/**
 * 思考等级拉满时的对话输入框底部 WebGL2 长虹玻璃流光特效（源自 PromptBar）。
 * 支持打字实时充能加速、视口不可见暂停与平滑淡出释放。
 */
export function PromptSparkLight({
  active,
  chargeRef,
  sparkColor,
  sparkBoost = 1,
}: PromptSparkLightProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [illuminated, setIlluminated] = useState(active);

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (illuminated === active) return;
    if (active || reduce) {
      setIlluminated(active);
      return;
    }
    const timer = window.setTimeout(() => setIlluminated(false), LIGHT_DURATION);
    return () => clearTimeout(timer);
  }, [active, illuminated]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !illuminated) return;
    const gl = canvas.getContext('webgl2', {
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
    });
    if (!gl) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const still = reduce || sparkBoost <= 0;
    let frame = 0;
    let last = 0;
    let t = 0;
    let energy = 0;
    let visible = true;
    let program: WebGLProgram | null = null;
    let timeLoc: WebGLUniformLocation | null = null;
    let powerLoc: WebGLUniformLocation | null = null;

    chargeRef.current = still ? 0 : 1;

    const draw = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      chargeRef.current *= Math.exp(-3.2 * dt);
      energy += (chargeRef.current - energy) * (1 - Math.exp(-12 * dt));
      t += dt * (0.52 + energy * 0.82);
      gl.uniform1f(timeLoc, t);
      gl.uniform1f(powerLoc, energy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!still) frame = requestAnimationFrame(draw);
    };

    const sync = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (visible && program) draw(performance.now());
    };

    const init = () => {
      const next = gl.createProgram();
      if (!next) return;
      const attach = (type: number, source: string) => {
        const shader = gl.createShader(type);
        if (!shader) return;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(next, shader);
        gl.deleteShader(shader);
      };
      attach(gl.VERTEX_SHADER, VERTEX);
      attach(gl.FRAGMENT_SHADER, FRAGMENT);
      gl.linkProgram(next);
      if (!gl.getProgramParameter(next, gl.LINK_STATUS)) {
        gl.deleteProgram(next);
        return;
      }
      program = next;
      gl.useProgram(program);
      timeLoc = gl.getUniformLocation(program, 'time');
      powerLoc = gl.getUniformLocation(program, 'power');
      const [r, g, b] = parseAccentRgb(canvas, sparkColor);
      gl.uniform3f(
        gl.getUniformLocation(program, 'accent'),
        r / 255,
        g / 255,
        b / 255,
      );
      sync();
    };

    const lost = (event: Event) => {
      event.preventDefault();
      cancelAnimationFrame(frame);
      program = null;
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(canvas);
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', init);
    init();

    return () => {
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', init);
      cancelAnimationFrame(frame);
      if (!gl.isContextLost() && program) {
        gl.useProgram(null);
        gl.deleteProgram(program);
      }
    };
  }, [chargeRef, illuminated, sparkBoost, sparkColor]);

  return (
    <canvas
      ref={canvasRef}
      width={896}
      height={200}
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 left-0 z-0 h-[100px] w-full rounded-[inherit] transition-opacity duration-[340ms] ease-[cubic-bezier(0.32,0,0.18,1)]"
      style={{
        color: sparkColor || 'rgb(var(--accent-primary))',
        opacity: active ? 1 : 0,
        background:
          'linear-gradient(transparent 55%, color-mix(in srgb, currentColor 18%, transparent))',
      }}
    />
  );
}
