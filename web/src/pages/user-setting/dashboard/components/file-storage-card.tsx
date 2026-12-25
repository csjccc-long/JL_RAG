import { animate, motion, useMotionValue } from 'framer-motion';
import { FolderOpen, HardDrive } from 'lucide-react';
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { IDataset } from '@/interfaces/database/dataset';

import './file-storage-card.css';
import { RollingNumber } from './rolling-number';

const CH = 104; // 基线以上：各类文件占用高度
const BH = 22; // 基线以下：索引缓存占用高度
const SEG_GAP = 2;
const LIFT = 2;
const TIP_W = 142;
const SPRING = { type: 'spring' as const, stiffness: 380, damping: 34 };

const FILE_CATS = [
  { key: 'pdf', zh: 'PDF 文档', en: 'PDF', color: 'var(--stb-c1)' },
  { key: 'doc', zh: 'Word / Doc', en: 'Word', color: 'var(--stb-c2)' },
  { key: 'sheet', zh: '表格 / CSV', en: 'Sheet', color: 'var(--stb-c3)' },
  { key: 'md', zh: 'Markdown', en: 'MD / Txt', color: 'var(--stb-c4)' },
] as const;

const MONTHS = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
];
const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const DAY_MS = 86400000;

type Mode = 'Day' | 'Week';
type Bar = { vals: number[]; esc: number; label: string; short: string };

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fmtDate = (ms: number, isZh: boolean) => {
  const d = new Date(ms);
  return isZh
    ? `${MONTHS[d.getUTCMonth()]}${d.getUTCDate()}日`
    : `${MONTHS_EN[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

function makeFileBars(
  mode: Mode,
  n: number,
  scaleFactor: number,
  isZh: boolean,
): Bar[] {
  const rnd = mulberry(mode === 'Day' ? 4396 : 9117);
  // 各类文件单日基准增量（MB）：PDF、Word、表格、Markdown
  const base = [42, 28, 16, 20].map((v) => v * scaleFactor);
  const lastMs = Date.now();
  const out: Bar[] = [];
  for (let i = 0; i < 30; i++) {
    const back = 29 - i;
    if (mode === 'Day') {
      const ms = lastMs - back * DAY_MS;
      const wd = new Date(ms).getUTCDay();
      const quiet = wd === 0 || wd === 6 ? 0.58 : 1;
      const surge = rnd() < 0.14 ? 1.48 : 1;
      const vals = base.map((b, k) =>
        Math.max(
          2,
          Math.round(
            b * quiet * (0.62 + rnd() * 0.78) * (k === 0 ? surge : 1),
          ),
        ),
      );
      const esc = Math.max(2, Math.round((4 + rnd() * 10) * quiet * surge));
      out.push({
        vals,
        esc,
        label: fmtDate(ms, isZh),
        short: fmtDate(ms, isZh),
      });
    } else {
      const end = lastMs - back * 7 * DAY_MS;
      const start = end - 6 * DAY_MS;
      const vals = base.map((b) =>
        Math.max(10, Math.round(b * 4.8 * (0.72 + rnd() * 0.56))),
      );
      const esc = Math.max(8, Math.round((24 + rnd() * 38) * scaleFactor));
      const label = `${fmtDate(start, isZh)} – ${fmtDate(end, isZh)}`;
      out.push({ vals, esc, label, short: fmtDate(start, isZh) });
    }
  }
  return out.slice(30 - n);
}

const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

const formatSizeMB = (mb: number) => {
  if (mb >= 1024) {
    return { num: (mb / 1024).toFixed(1), unit: 'GB' };
  }
  return { num: Math.round(mb).toLocaleString('en-US'), unit: 'MB' };
};

/** 生成右上区域平滑下凹的文件/文件夹卡片 SVG 路径 */
function buildFolderPath(w: number, h: number, notchW: number, notchH: number) {
  const r = 22;
  const nr = 18;
  const nx = Math.max(r + nr + 24, w - notchW);
  const nh = Math.min(notchH, h - r * 2 - 12);
  return [
    `M ${r} 0.5`,
    `L ${nx - nr} 0.5`,
    `Q ${nx} 0.5 ${nx} ${nr}`,
    `L ${nx} ${nh - nr}`,
    `Q ${nx} ${nh} ${nx + nr} ${nh}`,
    `L ${w - r} ${nh}`,
    `Q ${w - 0.5} ${nh} ${w - 0.5} ${nh + r}`,
    `L ${w - 0.5} ${h - r}`,
    `Q ${w - 0.5} ${h - 0.5} ${w - r} ${h - 0.5}`,
    `L ${r} ${h - 0.5}`,
    `Q 0.5 ${h - 0.5} 0.5 ${h - r}`,
    `L 0.5 ${r}`,
    `Q 0.5 0.5 ${r} 0.5`,
    'Z',
  ].join(' ');
}

type FileStorageCardProps = {
  knowledgeBases: IDataset[];
  bars?: number;
  gap?: number;
};

export function FileStorageCard({
  knowledgeBases,
  bars = 18,
  gap = 5,
}: FileStorageCardProps) {
  const { i18n } = useTranslation();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');

  const n = Math.max(2, Math.round(bars));
  const [mode, setMode] = useState<Mode>('Week');
  const [at, setAt] = useState<number | null>(null);
  const [seen, setSeen] = useState(false);

  const cardRef = useRef<HTMLElement | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const [cardSize, setCardSize] = useState({ w: 360, h: 320 });
  const [plotWidth, setPlotWidth] = useState(300);

  // 监测卡片与绘图区尺寸，让文件凹槽 SVG 和柱状图宽度 100% 自适应
  useEffect(() => {
    const cardEl = cardRef.current;
    const plotEl = plotRef.current;
    if (!cardEl || !plotEl) return;
    const sync = () => {
      const cr = cardEl.getBoundingClientRect();
      const pr = plotEl.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) {
        setCardSize({ w: Math.round(cr.width), h: Math.round(cr.height) });
      }
      if (pr.width > 0) {
        setPlotWidth(Math.round(pr.width));
      }
    };
    const ro = new ResizeObserver(sync);
    ro.observe(cardEl);
    ro.observe(plotEl);
    sync();
    return () => ro.disconnect();
  }, []);

  // 首次进入视口时触发柱子从基线向上生长
  useEffect(() => {
    const el = cardRef.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);

  // 根据知识库文档总量计算缩放系数（离线或空账号时使用默认演示比例）
  const totalDocs = useMemo(
    () => knowledgeBases.reduce((s, kb) => s + (kb.document_count || 0), 0),
    [knowledgeBases],
  );
  const scaleFactor = useMemo(
    () => (totalDocs > 0 ? Math.max(0.6, Math.min(3.5, totalDocs / 80)) : 1),
    [totalDocs],
  );

  const data = useMemo(
    () => makeFileBars(mode, n, scaleFactor, isZh),
    [mode, n, scaleFactor, isZh],
  );

  const CW = Math.max(180, plotWidth);
  const g = Math.max(2, Math.min(gap, (CW - 4 * n) / (n - 1)));
  const bw = (CW - g * (n - 1)) / n;
  const r = Math.min(4, bw / 2);

  const totals = data.map((b) => sum(b.vals));
  const maxT = Math.max(1, ...totals);
  const maxE = Math.max(1, ...data.map((b) => b.esc));
  const scale = (CH - LIFT - 2 - SEG_GAP * (FILE_CATS.length - 1)) / maxT;

  const layout = data.map((b) => {
    let y = 0;
    const segs = b.vals.map((v) => {
      const h = Math.max(3, v * scale);
      const s = { bottom: y, h };
      y += h + SEG_GAP;
      return s;
    });
    return {
      segs,
      top: y - SEG_GAP,
      esc: Math.max(3, (b.esc / maxE) * (BH - LIFT - 2)),
    };
  });

  const totalMB = sum(totals);
  const formattedTotal = formatSizeMB(totalMB);

  // 磁盘总容量与占用（右上角独立胶囊展示）
  const diskTotalGB = 256;
  const diskUsedGB = Math.min(
    diskTotalGB - 4,
    Number((totalMB / 1024 + 42.6).toFixed(1)),
  );
  const diskPct = Math.round((diskUsedGB / diskTotalGB) * 100);

  const ringX = useMotionValue(0);
  const ringY = useMotionValue(0);
  const ringH = useMotionValue(0);
  const tipX = useMotionValue(0);
  const was = useRef<number | null>(null);

  useEffect(() => {
    if (at === null || at >= n) {
      was.current = null;
      return;
    }
    const L = layout[at];
    const left = at * (bw + g);
    const x = left - 3;
    const up = seen ? L.top : 0;
    const down = seen ? L.esc : 0;
    const y = CH - LIFT - up - 3;
    const h = up + LIFT + 1 + LIFT + down + 6;
    const right = left + bw + 8;
    const tx =
      right + TIP_W <= CW || left - 8 - TIP_W < 0
        ? Math.min(CW - TIP_W, right)
        : left - 8 - TIP_W;
    const go = (mv: typeof ringX, v: number) => {
      if (was.current === null) mv.set(v);
      else animate(mv, v, SPRING);
    };
    go(ringX, x);
    go(ringY, y);
    go(ringH, h);
    go(tipX, tx);
    was.current = at;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, n, bw, g, mode, seen, CW]);

  const pick = (e: React.PointerEvent) => {
    const b = plotRef.current?.getBoundingClientRect();
    if (!b || b.width === 0) return;
    const i = Math.floor(((e.clientX - b.left) / b.width) * n);
    setAt(Math.max(0, Math.min(n - 1, i)));
  };

  const cur = at !== null && at < n ? data[at] : null;
  const top2 = cur
    ? cur.vals
        .map((v, k) => ({ v, k }))
        .sort((a, b) => b.v - a.v)
        .slice(0, 2)
    : [];

  const folderPath = useMemo(
    () => buildFolderPath(cardSize.w, cardSize.h, 162, 52),
    [cardSize.w, cardSize.h],
  );

  return (
    <article
      ref={cardRef}
      className="fsc-wrap col-span-12 lg:col-span-5"
    >
      {/* 右上角平滑下凹区域内的独立胶囊态磁盘占用卡片 */}
      <div
        className="fsc-disk-pill"
        title={
          isZh
            ? `磁盘占用 ${diskUsedGB} GB / ${diskTotalGB} GB (${diskPct}%)`
            : `Disk usage ${diskUsedGB} / ${diskTotalGB} GB (${diskPct}%)`
        }
      >
        <span className="fsc-disk-icon">
          <HardDrive className="size-3.5" />
        </span>
        <div className="fsc-disk-info">
          <div className="fsc-disk-text">
            <span className="fsc-disk-used">
              <RollingNumber value={diskUsedGB} delay={0.1} /> GB
            </span>
            <span className="fsc-disk-total">/ {diskTotalGB} GB</span>
          </div>
          <div className="fsc-disk-track">
            <motion.div
              className="fsc-disk-fill"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: seen ? 1 : 0 }}
              transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
              style={{
                width: `${diskPct}%`,
                transformOrigin: 'left center',
              }}
            />
          </div>
        </div>
      </div>

      {/* 文件形状（右上平滑下凹）矢量外壳 */}
      <svg
        className="fsc-shape-svg"
        viewBox={`0 0 ${cardSize.w} ${cardSize.h}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path className="fsc-shape-path" d={folderPath} />
      </svg>

      {/* StackedBars 文件类型存储占用堆叠柱状图 */}
      <div
        className="stb"
        data-scrub={cur ? '' : undefined}
        style={
          {
            ['--stb-r' as string]: `${r}px`,
            ['--stb-rr' as string]: `${r + 3}px`,
          } as CSSProperties
        }
      >
        <div className="stb-head">
          <div className="stb-titles">
            <span className="dash-icon-pill !size-7 !rounded-[9px]">
              <FolderOpen className="size-3.5" />
            </span>
            <div className="stb-title">
              {isZh ? '文件存储占用' : 'File Storage'}
            </div>
          </div>
        </div>

        <div className="stb-sub-row">
          <div className="stb-figure">
            <span
              className="stb-num"
              aria-label={`${formattedTotal.num} ${formattedTotal.unit}`}
            >
              <RollingNumber value={formattedTotal.num} delay={0.08} />
            </span>
            <span className="stb-unit">{formattedTotal.unit}</span>
          </div>

          <div className="stb-seg-ctl" data-mode={mode} role="tablist">
            <span className="stb-thumb" aria-hidden="true" />
            {(['Day', 'Week'] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                data-on={mode === m || undefined}
                className="stb-tab"
                onClick={() => setMode(m)}
              >
                {m === 'Day' ? (isZh ? '按日' : 'Day') : isZh ? '按周' : 'Week'}
              </button>
            ))}
          </div>
        </div>

        <div
          ref={plotRef}
          className="stb-plot"
          style={{ height: CH + 1 + BH }}
          onPointerDown={(e) => {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            pick(e);
          }}
          onPointerMove={pick}
          onPointerUp={(e) => {
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            if (e.pointerType !== 'mouse') setAt(null);
          }}
          onPointerCancel={() => setAt(null)}
          onPointerLeave={() => setAt(null)}
        >
          <span className="stb-base" style={{ top: CH }} />
          {data.map((_, i) => (
            <div
              key={i}
              className="stb-col"
              data-on={at === i || undefined}
              style={
                {
                  left: i * (bw + g),
                  width: bw,
                  ['--i' as string]: i,
                } as CSSProperties
              }
            >
              {layout[i].segs.map((s, k) => (
                <span
                  key={k}
                  className="stb-bar"
                  style={
                    {
                      ['--c' as string]: FILE_CATS[k].color,
                      ['--stb-bg-pos' as string]: `${(i * 7 + k * 5) % 22}px ${(k * 9 + i * 3) % 22}px`,
                      bottom: BH + 1 + LIFT + (seen ? s.bottom : 0),
                      height: seen ? s.h : 0,
                    } as CSSProperties
                  }
                />
              ))}
              <span
                className="stb-esc"
                style={
                  {
                    ['--stb-bg-pos' as string]: `${(i * 11) % 22}px 6px`,
                    top: CH + 1 + LIFT,
                    height: seen ? layout[i].esc : 0,
                  } as CSSProperties
                }
              />
            </div>
          ))}

          <motion.span
            className="stb-ring"
            aria-hidden="true"
            style={{ x: ringX, y: ringY, height: ringH, width: bw + 6 }}
          />

          <motion.div
            className="stb-tip"
            style={{ x: tipX, width: TIP_W }}
            aria-hidden={!cur}
          >
            {cur && at !== null && (
              <>
                <div className="stb-tip-head">
                  <span>{cur.label}</span>
                  <b>{totals[at]} MB</b>
                </div>
                {top2.map(({ v, k }) => (
                  <div className="stb-tip-row" key={FILE_CATS[k].key}>
                    <i
                      style={
                        {
                          ['--c' as string]: FILE_CATS[k].color,
                        } as CSSProperties
                      }
                    />
                    <span>{isZh ? FILE_CATS[k].zh : FILE_CATS[k].en}</span>
                    <b>{v} MB</b>
                  </div>
                ))}
                <div className="stb-tip-row" data-esc="">
                  <i />
                  <span>{isZh ? '索引缓存' : 'Index Cache'}</span>
                  <b>{cur.esc} MB</b>
                </div>
              </>
            )}
          </motion.div>
        </div>

        <div className="stb-axis">
          <span>{data[0]?.short}</span>
          <span>{data[n - 1]?.short}</span>
        </div>

        <div className="stb-legend">
          {FILE_CATS.map((cat) => (
            <span key={cat.key} className="stb-legend-item">
              <span
                className="stb-legend-dot"
                style={{ background: cat.color }}
              />
              {isZh ? cat.zh : cat.en}
            </span>
          ))}
        </div>
      </div>
    </article>
  );
}
