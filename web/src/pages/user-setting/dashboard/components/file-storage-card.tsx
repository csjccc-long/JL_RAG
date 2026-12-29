import { useQuery } from '@tanstack/react-query';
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
import fileManagerService from '@/services/file-manager-service';

import './file-storage-card.css';
import { RollingNumber } from './rolling-number';

const CH = 104; // 基线以上：各类文件占用高度
const BH = 22; // 基线以下：其他类型文件占用高度
const SEG_GAP = 2;
const LIFT = 2;
const TIP_W = 148;
const SPRING = { type: 'spring' as const, stiffness: 380, damping: 34 };

const FILE_CATS = [
  { key: 'pdf', zh: 'PDF 文档', en: 'PDF', color: 'var(--stb-c1)' },
  { key: 'doc', zh: 'Word / Doc', en: 'Word', color: 'var(--stb-c2)' },
  { key: 'sheet', zh: '表格 / CSV', en: 'Sheet', color: 'var(--stb-c3)' },
  { key: 'md', zh: 'Markdown / 文本', en: 'MD / Txt', color: 'var(--stb-c4)' },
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
type Bar = {
  /** 各类别精确字节数 [pdf, doc, sheet, md] */
  vals: number[];
  /** 其他类型精确字节数 */
  esc: number;
  /** 该时间桶内文件数 */
  count: number;
  label: string;
  short: string;
};

type RealFileRecord = {
  id?: string;
  name?: string;
  size?: number;
  type?: string;
  create_time?: number | string;
};

const fmtDate = (ms: number, isZh: boolean) => {
  const d = new Date(ms);
  return isZh
    ? `${MONTHS[d.getMonth()]}${d.getDate()}日`
    : `${MONTHS_EN[d.getMonth()]} ${d.getDate()}`;
};

function parseFileTimestamp(raw?: number | string): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e12 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function classifyFileExt(name = ''): number {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 0;
  if (ext === 'doc' || ext === 'docx' || ext === 'rtf' || ext === 'ppt' || ext === 'pptx')
    return 1;
  if (ext === 'xls' || ext === 'xlsx' || ext === 'csv' || ext === 'tsv')
    return 2;
  if (
    ext === 'md' ||
    ext === 'markdown' ||
    ext === 'txt' ||
    ext === 'json' ||
    ext === 'html' ||
    ext === 'htm'
  )
    return 3;
  return -1; // 图片/音视频/其他类型归入下方 esc 轨
}

/**
 * 递归抓取文件管理根目录及所有子目录（包含 .knowledgebase 下的知识库文档目录）的真实文件列表，
 * 避免仅查根目录时只看到文件夹而漏掉子目录内的全部真实文件。
 */
async function fetchAllRealFiles(): Promise<RealFileRecord[]> {
  const collected = new Map<string, RealFileRecord>();
  const visitedFolders = new Set<string>();
  const MAX_DEPTH = 3;
  const MAX_FOLDER_REQUESTS = 30;
  let folderReqCount = 0;

  const listDir = async (parentId?: string): Promise<RealFileRecord[]> => {
    try {
      const params: Record<string, unknown> = { page: 1, page_size: 100 };
      if (parentId) params.parent_id = parentId;
      const res = await fileManagerService.listFile(params);
      const payload = res?.data?.data ?? res?.data;
      return Array.isArray(payload?.files)
        ? (payload.files as RealFileRecord[])
        : [];
    } catch {
      return [];
    }
  };

  let frontier: Array<{ id?: string; depth: number }> = [{ depth: 0 }];

  while (frontier.length > 0) {
    const batch = frontier;
    frontier = [];
    const results = await Promise.all(batch.map((item) => listDir(item.id)));

    results.forEach((items, idx) => {
      const depth = batch[idx].depth;
      for (const item of items) {
        const isFolder = item.type === 'folder';
        if (isFolder) {
          if (
            item.id &&
            depth < MAX_DEPTH &&
            !visitedFolders.has(item.id) &&
            folderReqCount < MAX_FOLDER_REQUESTS
          ) {
            visitedFolders.add(item.id);
            folderReqCount += 1;
            frontier.push({ id: item.id, depth: depth + 1 });
          }
        } else {
          const key = item.id || `${item.name}-${item.create_time}-${item.size}`;
          if (!collected.has(key)) {
            collected.set(key, item);
          }
        }
      }
    });
  }

  return Array.from(collected.values());
}

function buildRealFileBars(
  files: RealFileRecord[],
  mode: Mode,
  n: number,
  isZh: boolean,
): Bar[] {
  const stepMs = mode === 'Day' ? DAY_MS : 7 * DAY_MS;

  // 若最近窗口内没有文件，但历史有真实文件，则将终点锚定到最新文件的创建时间，确保真实数据完整可见
  const now = Date.now();
  const timestamps = files
    .map((f) => parseFileTimestamp(f.create_time))
    .filter((ts): ts is number => ts !== null);
  const latestFileTs = timestamps.length > 0 ? Math.max(...timestamps) : now;
  const hasRecent = timestamps.some((ts) => ts >= now - n * stepMs);
  const anchorEnd = hasRecent ? now : latestFileTs;

  // 对齐到当天结束，使同一天上传的文件稳稳落入最后一个柱子
  const endDate = new Date(anchorEnd);
  endDate.setHours(23, 59, 59, 999);
  const windowEnd = endDate.getTime();
  const windowStart = windowEnd - n * stepMs + 1;

  const buckets: Bar[] = Array.from({ length: n }, (_, i) => {
    const start = windowStart + i * stepMs;
    const end = Math.min(windowEnd, start + stepMs - 1);
    return {
      vals: [0, 0, 0, 0],
      esc: 0,
      count: 0,
      label:
        mode === 'Day'
          ? fmtDate(end, isZh)
          : `${fmtDate(start, isZh)} – ${fmtDate(end, isZh)}`,
      short: fmtDate(start, isZh),
    };
  });

  for (const f of files) {
    if (f.type === 'folder') continue;
    const sizeBytes = Math.max(0, Number(f.size) || 0);
    const ts = parseFileTimestamp(f.create_time) ?? windowEnd;
    if (ts < windowStart || ts > windowEnd) continue;
    const idx = Math.max(
      0,
      Math.min(n - 1, Math.floor((ts - windowStart) / stepMs)),
    );
    const cat = classifyFileExt(f.name);
    if (cat >= 0) {
      buckets[idx].vals[cat] += sizeBytes;
    } else {
      buckets[idx].esc += sizeBytes;
    }
    buckets[idx].count += 1;
  }

  return buckets;
}

const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

const formatBytesParts = (bytes: number) => {
  if (bytes >= 1024 * 1024 * 1024) {
    return { num: (bytes / (1024 * 1024 * 1024)).toFixed(2), unit: 'GB' };
  }
  if (bytes >= 1024 * 1024) {
    return { num: (bytes / (1024 * 1024)).toFixed(1), unit: 'MB' };
  }
  if (bytes >= 1024) {
    return { num: (bytes / 1024).toFixed(1), unit: 'KB' };
  }
  if (bytes > 0) {
    return { num: String(Math.round(bytes)), unit: 'B' };
  }
  return { num: '0', unit: 'MB' };
};

const formatBytesText = (bytes: number) => {
  const { num, unit } = formatBytesParts(bytes);
  return `${num} ${unit}`;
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

  // 递归拉取当前账号文件管理根目录及所有子目录（含 .knowledgebase 知识库文件）的真实文件列表
  const { data: realFiles = [] } = useQuery({
    queryKey: ['dashboard-real-files-recursive'],
    queryFn: fetchAllRealFiles,
    staleTime: 60_000,
  });

  const realFileCount = realFiles.length;
  const totalDocs = useMemo(
    () => knowledgeBases.reduce((s, kb) => s + (kb.document_count || 0), 0),
    [knowledgeBases],
  );

  const data = useMemo(
    () => buildRealFileBars(realFiles, mode, n, isZh),
    [realFiles, mode, n, isZh],
  );

  const CW = Math.max(180, plotWidth);
  const g = Math.max(2, Math.min(gap, (CW - 4 * n) / (n - 1)));
  const bw = (CW - g * (n - 1)) / n;
  const r = Math.min(4, bw / 2);

  const totals = data.map((b) => sum(b.vals) + b.esc);
  const maxT = Math.max(1, ...data.map((b) => sum(b.vals)));
  const maxE = Math.max(1, ...data.map((b) => b.esc));
  const scale = (CH - LIFT - 2 - SEG_GAP * (FILE_CATS.length - 1)) / maxT;

  const layout = data.map((b) => {
    let y = 0;
    const segs = b.vals.map((v) => {
      const h = v > 0 ? Math.max(4, v * scale) : 0;
      const s = { bottom: y, h };
      if (h > 0) y += h + SEG_GAP;
      return s;
    });
    return {
      segs,
      top: Math.max(0, y - SEG_GAP),
      esc: b.esc > 0 ? Math.max(4, (b.esc / maxE) * (BH - LIFT - 2)) : 0,
    };
  });

  const allRealSizeBytes = useMemo(
    () => realFiles.reduce((acc, f) => acc + (Number(f.size) || 0), 0),
    [realFiles],
  );
  const formattedTotal = formatBytesParts(allRealSizeBytes);
  const totalCountBadge = Math.max(realFileCount, totalDocs);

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
      {/* 右上角平滑下凹区域内的独立胶囊态真实文件统计卡片 */}
      <div
        className="fsc-disk-pill"
        title={
          isZh
            ? `已存储 ${formattedTotal.num} ${formattedTotal.unit} · 共 ${totalCountBadge} 个文件`
            : `Stored ${formattedTotal.num} ${formattedTotal.unit} · ${totalCountBadge} files`
        }
      >
        <span className="fsc-disk-icon">
          <HardDrive className="size-3.5" />
        </span>
        <div className="fsc-disk-info">
          <div className="fsc-disk-text">
            <span className="fsc-disk-used">
              <RollingNumber value={formattedTotal.num} delay={0.1} />{' '}
              {formattedTotal.unit}
            </span>
            <span className="fsc-disk-total">
              · {totalCountBadge} {isZh ? '文件' : 'files'}
            </span>
          </div>
          <div className="fsc-disk-track">
            <motion.div
              className="fsc-disk-fill"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: seen ? 1 : 0 }}
              transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
              style={{
                width: `${allRealSizeBytes > 0 ? 100 : 0}%`,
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
                  <b>{formatBytesText(totals[at])}</b>
                </div>
                {top2
                  .filter(({ v }) => v > 0)
                  .map(({ v, k }) => (
                    <div className="stb-tip-row" key={FILE_CATS[k].key}>
                      <i
                        style={
                          {
                            ['--c' as string]: FILE_CATS[k].color,
                          } as CSSProperties
                        }
                      />
                      <span>{isZh ? FILE_CATS[k].zh : FILE_CATS[k].en}</span>
                      <b>{formatBytesText(v)}</b>
                    </div>
                  ))}
                {cur.esc > 0 && (
                  <div className="stb-tip-row" data-esc="">
                    <i />
                    <span>{isZh ? '其他文件' : 'Other Files'}</span>
                    <b>{formatBytesText(cur.esc)}</b>
                  </div>
                )}
                {totals[at] === 0 && (
                  <div className="stb-tip-row">
                    <span>{isZh ? '该时段无新增文件' : 'No files added'}</span>
                  </div>
                )}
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
