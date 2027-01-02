import {
  FileApiAction,
  useDownloadFile,
  useGetFolderId,
} from '@/hooks/use-file-request';
import { IFile } from '@/interfaces/database/file-manager';
import fileManagerService from '@/services/file-manager-service';
import { isGoDatasetBackend } from '@/utils/api-proxy-scheme';
import { formatFileSize } from '@/utils/common-util';
import { formatDate } from '@/utils/date';
import {
  getExtension,
  isSupportedPreviewDocumentType,
} from '@/utils/document-util';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  FileText,
  Folder,
  FolderPlus,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import './file-manager-board.css';
import { FilesIntroStage } from './files-intro-stage';
import { SoftPlasticDeck, type DeckBucketItem } from './soft-plastic-deck';
import { useNavigateToOtherFolder } from './use-navigate-to-folder';
import { isFolderType, isSkillsFolder, sortFileList } from './util';

interface BoardBucket extends DeckBucketItem {
  totalSize: number;
  folderRecord?: IFile;
  files: IFile[];
}

export interface FileManagerBoardProps {
  files: IFile[];
  total: number;
  loading: boolean;
  onEnterFileManager: () => void;
  onUploadFile: () => void;
  onCreateFolder: () => void;
}

const DOC_EXTS = new Set([
  'pdf',
  'doc',
  'docx',
  'txt',
  'md',
  'markdown',
  'ppt',
  'pptx',
  'rtf',
  'html',
  'htm',
]);

const SHEET_EXTS = new Set(['xls', 'xlsx', 'csv', 'tsv', 'json', 'jsonl']);

const MEDIA_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'mp3',
  'wav',
  'mp4',
  'mov',
]);

function formatShortRelativeTime(ts?: number): string {
  if (!ts) return '—';
  const now = Date.now();
  const diff = Math.max(0, now - ts);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < hour) {
    const mins = Math.max(1, Math.floor(diff / minute));
    return `${mins}m`;
  }
  if (diff < day) {
    return `${Math.floor(diff / hour)}h`;
  }
  if (diff < 14 * day) {
    return `${Math.floor(diff / day)}d`;
  }
  const formatted = formatDate(ts);
  return formatted ? formatted.slice(0, 10) : '—';
}

export function FileManagerBoard({
  files,
  total,
  loading,
  onEnterFileManager,
  onUploadFile,
  onCreateFolder,
}: FileManagerBoardProps) {
  const { t } = useTranslation('translation', { keyPrefix: 'fileManager' });
  const navigate = useNavigate();
  const folderId = useGetFolderId();
  const navigateToOtherFolder = useNavigateToOtherFolder();
  const { downloadFile } = useDownloadFile();
  const isSkillsEnabled = useMemo(() => isGoDatasetBackend(), []);
  const folderGradId = useId();
  const folderGlowId = useId();
  const stageBgGradId = useId();
  const stageGlowTopId = useId();
  const stageGlowBotId = useId();

  // Fetch a broader snapshot of the current directory for board statistics & 3D deck
  const { data: snapshotData } = useQuery({
    queryKey: [FileApiAction.FetchFileList, 'board-snapshot', folderId],
    staleTime: 30_000,
    queryFn: async () => {
      const { data } = await fileManagerService.listFile({
        parent_id: folderId,
        page: 1,
        page_size: 100,
      });
      return data?.data;
    },
  });

  const mergedFiles = useMemo(() => {
    const source =
      snapshotData?.files && snapshotData.files.length > 0
        ? snapshotData.files
        : files ?? [];
    return sortFileList(source, isSkillsEnabled).files;
  }, [snapshotData, files, isSkillsEnabled]);

  const effectiveTotal = Math.max(
    snapshotData?.total ?? total ?? 0,
    mergedFiles.length,
  );

  // Separate folders and non-folder files
  const {
    folderItems,
    regularFiles,
    linkedFiles,
    unlinkedFiles,
    docFiles,
    sheetFiles,
    mediaFiles,
    totalBytes,
  } = useMemo(() => {
    const folders: IFile[] = [];
    const docsOnly: IFile[] = [];
    const linked: IFile[] = [];
    const unlinked: IFile[] = [];
    const docs: IFile[] = [];
    const sheets: IFile[] = [];
    const media: IFile[] = [];
    let bytes = 0;

    for (const item of mergedFiles) {
      bytes += item.size || 0;
      if (isFolderType(item.type)) {
        folders.push(item);
      } else {
        docsOnly.push(item);
        if ((item.kbs_info?.length ?? 0) > 0) {
          linked.push(item);
        } else {
          unlinked.push(item);
        }
        const ext = getExtension(item.name).toLowerCase();
        if (DOC_EXTS.has(ext)) {
          docs.push(item);
        } else if (SHEET_EXTS.has(ext)) {
          sheets.push(item);
        } else if (MEDIA_EXTS.has(ext)) {
          media.push(item);
        }
      }
    }

    return {
      folderItems: folders,
      regularFiles: docsOnly,
      linkedFiles: linked,
      unlinkedFiles: unlinked,
      docFiles: docs,
      sheetFiles: sheets,
      mediaFiles: media,
      totalBytes: bytes,
    };
  }, [mergedFiles]);

  // Build interactive buckets for the Three.js SoftPlasticDeck
  const buckets = useMemo<BoardBucket[]>(() => {
    const list: BoardBucket[] = [
      {
        id: 'all',
        label: t('boardAllFiles', { defaultValue: '全部文件' }),
        subtitle: formatFileSize(totalBytes) || '0 B',
        count: effectiveTotal,
        totalSize: totalBytes,
        kind: 'all',
        files: mergedFiles,
      },
      {
        id: 'linked',
        label: t('boardLinkedKb', { defaultValue: '已关联知识库' }),
        subtitle: t('boardLinkedSub', { defaultValue: '已入库文档' }),
        count: linkedFiles.length,
        totalSize: linkedFiles.reduce((acc, f) => acc + (f.size || 0), 0),
        kind: 'linked',
        files: linkedFiles,
      },
      {
        id: 'unlinked',
        label: t('boardUnlinked', { defaultValue: '待关联文档' }),
        subtitle: t('boardUnlinkedSub', { defaultValue: '尚未加入知识库' }),
        count: unlinkedFiles.length,
        totalSize: unlinkedFiles.reduce((acc, f) => acc + (f.size || 0), 0),
        kind: 'unlinked',
        files: unlinkedFiles,
      },
      {
        id: 'docs',
        label: t('boardDocs', { defaultValue: '文档资料' }),
        subtitle: 'PDF · DOCX · MD',
        count: docFiles.length,
        totalSize: docFiles.reduce((acc, f) => acc + (f.size || 0), 0),
        kind: 'docs',
        files: docFiles,
      },
      {
        id: 'sheets',
        label: t('boardSheets', { defaultValue: '表格数据' }),
        subtitle: 'XLSX · CSV · JSON',
        count: sheetFiles.length,
        totalSize: sheetFiles.reduce((acc, f) => acc + (f.size || 0), 0),
        kind: 'sheets',
        files: sheetFiles,
      },
      {
        id: 'media',
        label: t('boardMedia', { defaultValue: '多媒体文件' }),
        subtitle: 'IMG · AUDIO · VIDEO',
        count: mediaFiles.length,
        totalSize: mediaFiles.reduce((acc, f) => acc + (f.size || 0), 0),
        kind: 'media',
        files: mediaFiles,
      },
    ];

    for (const folder of folderItems.slice(0, 6)) {
      list.push({
        id: `folder:${folder.id}`,
        label: folder.name,
        subtitle: t('folder', { defaultValue: '文件夹' }),
        count: 1,
        totalSize: folder.size || 0,
        kind: 'folder',
        folderRecord: folder,
        files: [folder],
      });
    }

    return list;
  }, [
    t,
    totalBytes,
    effectiveTotal,
    mergedFiles,
    linkedFiles,
    unlinkedFiles,
    docFiles,
    sheetFiles,
    mediaFiles,
    folderItems,
  ]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [introPhase, setIntroPhase] = useState<
    'bloom' | 'handoff' | 'spin' | 'done'
  >('bloom');
  const [spinTrigger, setSpinTrigger] = useState(0);
  const deckWrapRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);
  const backdropFrameRef = useRef<HTMLDivElement | null>(null);
  const backdropMediaRef = useRef<SVGSVGElement | null>(null);
  const expandStartedRef = useRef(false);
  const [stageRect, setStageRect] = useState({ w: 1200, h: 760 });

  const isExpanding = introPhase !== 'bloom';

  // ScrollExpand-style small centered rounded window (42%x58%, r=24px) -> full container (100%x100%)
  // with 1.35 -> 1.0 mediaZoom counter-scale, driven smoothly when handoff begins!
  useEffect(() => {
    const frame = backdropFrameRef.current;
    const media = backdropMediaRef.current;
    if (!frame || !media) return;

    const START_W = 42;
    const START_H = 58;
    const START_R = 24;
    const END_R = 0;
    const MEDIA_ZOOM = 1.35;

    const clamp = (v: number, a: number, b: number) =>
      v < a ? a : v > b ? b : v;
    const smooth = (edge0: number, edge1: number, x: number) => {
      const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const applyExpand = (p: number, opacity: number) => {
      const e = smooth(0, 1, p);
      const w = START_W + (100 - START_W) * e;
      const h = START_H + (100 - START_H) * e;
      const ix = Math.max(0, (100 - w) / 2);
      const iy = Math.max(0, (100 - h) / 2);
      const r = START_R + (END_R - START_R) * e;
      frame.style.opacity = `${opacity}`;
      frame.style.clipPath =
        e >= 0.999
          ? 'none'
          : `inset(${iy.toFixed(3)}% ${ix.toFixed(3)}% ${iy.toFixed(3)}% ${ix.toFixed(3)}% round ${r.toFixed(2)}px)`;
      media.style.transform = `scale(${(MEDIA_ZOOM + (1 - MEDIA_ZOOM) * e).toFixed(4)})`;
    };

    if (!isExpanding) {
      expandStartedRef.current = false;
      applyExpand(0, 0);
      return;
    }

    if (expandStartedRef.current) return;
    expandStartedRef.current = true;

    let rafId = 0;
    let current = 0;
    const startMs = performance.now();
    const EXPAND_DURATION_MS = 1050;

    const tick = (nowMs: number) => {
      const target = clamp((nowMs - startMs) / EXPAND_DURATION_MS, 0, 1);
      const k = 1 - Math.exp(-1 / 6);
      current += (target - current) * k;
      if (target >= 1 && Math.abs(1 - current) < 0.001) {
        applyExpand(1, 1);
        return;
      }
      const fadeIn = smooth(0, 0.16, current);
      applyExpand(current, fadeIn);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isExpanding]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(Math.round(el.clientWidth), 320);
      const h = Math.max(Math.round(el.clientHeight), 320);
      setStageRect((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Exact pixel-accurate folder front-flap path:
  // downward S-curve starts right beneath the [Board | List | Cards] view switcher on the right!
  const stageFlapPath = useMemo(() => {
    const { w, h } = stageRect;
    const r = 20;
    const stepY = 34;
    // Right toolbar ([Segmented ~120px] + [Search ~176px] + [+ Add File ~116px] + gaps) ≈ 430px
    const shelfWidth = Math.min(Math.max(w * 0.32, 340), 440);
    const sx1 = Math.max(r + 40, w - shelfWidth - 36);
    const sx2 = Math.min(w - r - 24, sx1 + 66);
    const c1 = sx1 + 32;
    const c2 = sx2 - 32;
    return [
      `M ${r} 1`,
      `L ${sx1} 1`,
      `C ${c1} 1, ${c2} ${stepY}, ${sx2} ${stepY}`,
      `L ${w - r} ${stepY}`,
      `A ${r} ${r} 0 0 1 ${w - 1} ${stepY + r}`,
      `L ${w - 1} ${h - r}`,
      `A ${r} ${r} 0 0 1 ${w - r} ${h - 1}`,
      `L ${r} ${h - 1}`,
      `A ${r} ${r} 0 0 1 1 ${h - r}`,
      `L 1 ${r}`,
      `A ${r} ${r} 0 0 1 ${r} 1`,
      'Z',
    ].join(' ');
  }, [stageRect]);

  const handleIntroReveal = useCallback(() => {
    setIntroPhase((prev) => (prev === 'bloom' ? 'handoff' : prev));
  }, []);

  const handleSpinHandoff = useCallback(() => {
    setIntroPhase((prev) => (prev === 'done' ? 'done' : 'spin'));
    setSpinTrigger((n) => n + 1);
  }, []);

  const handleIntroComplete = useCallback(() => {
    setIntroPhase('done');
  }, []);

  useEffect(() => {
    if (activeIndex >= buckets.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, buckets.length]);

  const activeBucket = buckets[activeIndex] ?? buckets[0];

  const handleOpenRecord = useCallback(
    (record: IFile) => {
      if (isFolderType(record.type)) {
        if (isSkillsFolder(record) && isSkillsEnabled) {
          navigate('/files/skills');
        } else {
          navigateToOtherFolder(record.id);
          onEnterFileManager();
        }
        return;
      }
      const ext = getExtension(record.name);
      if (isSupportedPreviewDocumentType(ext)) {
        window.open(
          `/document/${record.id}?ext=${ext}&resource=files`,
          '_blank',
          'noreferrer',
        );
      } else {
        downloadFile({ id: record.id, filename: record.name });
      }
    },
    [downloadFile, navigate, navigateToOtherFolder, onEnterFileManager],
  );

  const handleEnterActiveBucket = useCallback(() => {
    if (activeBucket?.kind === 'folder' && activeBucket.folderRecord) {
      handleOpenRecord(activeBucket.folderRecord);
      return;
    }
    onEnterFileManager();
  }, [activeBucket, handleOpenRecord, onEnterFileManager]);

  const timelineFiles = useMemo(() => {
    return [...mergedFiles]
      .sort(
        (a, b) =>
          (b.update_time || b.create_time || 0) -
          (a.update_time || a.create_time || 0),
      )
      .slice(0, 4);
  }, [mergedFiles]);

  const kbCoveragePct = useMemo(() => {
    if (regularFiles.length === 0) return 0;
    return Math.round((linkedFiles.length / regularFiles.length) * 100);
  }, [linkedFiles.length, regularFiles.length]);

  const folderDisplayFiles = useMemo(() => {
    return (activeBucket?.files ?? []).slice(0, 3);
  }, [activeBucket]);

  const peekFile = folderDisplayFiles[0];

  return (
    <section
      ref={stageRef}
      className="fmb-stage"
      data-intro={introPhase}
      data-testid="file-manager-board"
    >
      {/* Sculpted obsidian folder-flap container backdrop with ScrollExpand small-window -> full expansion */}
      <div
        ref={backdropFrameRef}
        className="fmb-stage-backdrop"
        style={{ height: stageRect.h }}
        aria-hidden="true"
      >
        <svg
          ref={backdropMediaRef}
          className="fmb-stage-backdrop-svg"
          viewBox={`0 0 ${stageRect.w} ${stageRect.h}`}
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient
              id={stageBgGradId}
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%"
            >
              <stop offset="0%" stopColor="#070a0e" />
              <stop offset="45%" stopColor="#030406" />
              <stop offset="100%" stopColor="#030406" />
            </linearGradient>
            <radialGradient id={stageGlowTopId} cx="44%" cy="28%" r="48%">
              <stop offset="0%" stopColor="rgb(0 190 180 / 0.14)" />
              <stop offset="100%" stopColor="rgb(0 0 0 / 0)" />
            </radialGradient>
            <radialGradient id={stageGlowBotId} cx="50%" cy="84%" r="46%">
              <stop offset="0%" stopColor="rgb(14 176 138 / 0.18)" />
              <stop offset="100%" stopColor="rgb(0 0 0 / 0)" />
            </radialGradient>
          </defs>
          <path
            d={stageFlapPath}
            fill={`url(#${stageBgGradId})`}
            stroke="rgba(255, 255, 255, 0.12)"
            strokeWidth="1"
          />
          <path d={stageFlapPath} fill={`url(#${stageGlowTopId})`} />
          <path d={stageFlapPath} fill={`url(#${stageGlowBotId})`} />
        </svg>
      </div>

      {/* Full-viewport 4-stage intro sculpture (unmounts cleanly after afterimage spin-swap) */}
      {introPhase !== 'done' && (
        <FilesIntroStage
          deckTargetRef={deckWrapRef}
          onRevealStart={handleIntroReveal}
          onSpinHandoff={handleSpinHandoff}
          onComplete={handleIntroComplete}
        />
      )}

      {/* ==================== TOP: THREE.JS OVERHEAD SOFT-PLASTIC DECK ==================== */}
      <div className="fmb-deck-wrap" ref={deckWrapRef}>
        <SoftPlasticDeck
          buckets={buckets}
          activeIndex={activeIndex}
          loading={loading}
          spinTrigger={spinTrigger}
          onSelectIndex={setActiveIndex}
          onActivateCurrent={handleEnterActiveBucket}
        />
      </div>

      {/* ==================== BOTTOM: RECESSED 3-PART FOLDER STAGE ==================== */}
      <div className="fmb-lower-stage">
        {/* LEFT WING: Timeline / Recent Activity */}
        <aside className="fmb-wing-panel fmb-wing-panel--left">
          <div className="fmb-side-header">
            <span className="fmb-side-title">
              {t('boardTimeline', { defaultValue: '时间线' })}
            </span>
            <span className="fmb-side-sub">
              {t('boardTimelineSub', { defaultValue: '近期文档动态' })}
            </span>
          </div>

          <div className="fmb-table-head">
            <span>{t('boardDateCol', { defaultValue: '时间' })}</span>
            <span>{t('boardEventCol', { defaultValue: '文档 / 事件' })}</span>
          </div>

          <div className="fmb-timeline-list">
            {timelineFiles.length > 0 ? (
              timelineFiles.map((item) => {
                const isFolder = isFolderType(item.type);
                const linkedCount = item.kbs_info?.length ?? 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="fmb-timeline-row"
                    onClick={() => handleOpenRecord(item)}
                  >
                    <span className="fmb-timeline-date">
                      {formatShortRelativeTime(
                        item.update_time || item.create_time,
                      )}
                    </span>
                    <span className="fmb-timeline-event">
                      <span className="fmb-timeline-name">{item.name}</span>
                      <span className="fmb-timeline-meta">
                        {isFolder
                          ? t('folder', { defaultValue: '文件夹' })
                          : linkedCount > 0
                            ? `${t('boardLinkedTag', {
                                defaultValue: '已关联',
                              })} ${linkedCount} ${t('knowledgeBase', {
                                defaultValue: '知识库',
                              })}`
                            : formatFileSize(item.size)}
                      </span>
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs opacity-50">
                {t('directoryEmpty', { defaultValue: '暂无文件' })}
              </div>
            )}
          </div>
        </aside>

        {/* CENTERPIECE: Sculpted 3D Translucent Glowing Folder Card */}
        <div className="fmb-folder-shell">
          <div className="fmb-folder-back" aria-hidden="true" />

          {/* 3 Peeking translucent document sheets */}
          <div className="fmb-peek-stack" aria-hidden="true">
            <div className="fmb-peek-sheet fmb-peek-sheet--back" />
            <div className="fmb-peek-sheet fmb-peek-sheet--mid" />
            <div className="fmb-peek-sheet fmb-peek-sheet--front">
              <div className="min-w-0 flex-1">
                <div className="fmb-peek-title">
                  {peekFile?.name ??
                    t('boardWorkspaceDocs', { defaultValue: 'RAG 知识文档库' })}
                </div>
                <div className="fmb-peek-sub">
                  {peekFile
                    ? formatDate(peekFile.update_time || peekFile.create_time)
                    : `${effectiveTotal} ${t('files', { defaultValue: '文件' })}`}
                </div>
              </div>
              <span className="fmb-peek-dot" />
            </div>
          </div>

          {/* Sculpted SVG-backed front folder pocket with backlit glass depth */}
          <div className="fmb-folder-pocket">
            <svg
              className="fmb-folder-pocket-svg"
              viewBox="0 0 460 270"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient
                  id={folderGradId}
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="100%"
                >
                  <stop offset="0%" stopColor="rgb(16 176 142 / 0.86)" />
                  <stop offset="52%" stopColor="rgb(10 132 114 / 0.82)" />
                  <stop offset="100%" stopColor="rgb(6 76 68 / 0.94)" />
                </linearGradient>
                <radialGradient id={folderGlowId} cx="58%" cy="54%" r="56%">
                  <stop offset="0%" stopColor="rgb(56 238 214 / 0.36)" />
                  <stop offset="55%" stopColor="rgb(14 176 138 / 0.12)" />
                  <stop offset="100%" stopColor="rgb(0 0 0 / 0)" />
                </radialGradient>
              </defs>
              <path
                d="M 22 1 L 166 1 C 186 1, 198 28, 224 28 L 438 28 C 450 28, 459 37, 459 49 L 459 269 L 1 269 L 1 22 C 1 10, 10 1, 22 1 Z"
                fill={`url(#${folderGradId})`}
                stroke="rgba(255, 255, 255, 0.28)"
                strokeWidth="1.2"
              />
              <path
                d="M 22 1 L 166 1 C 186 1, 198 28, 224 28 L 438 28 C 450 28, 459 37, 459 49 L 459 269 L 1 269 L 1 22 C 1 10, 10 1, 22 1 Z"
                fill={`url(#${folderGlowId})`}
              />
            </svg>

            <div className="fmb-folder-head">
              <div className="min-w-0">
                <div className="fmb-folder-title">
                  {activeBucket?.label ?? t('files', { defaultValue: '文件' })}
                </div>
                <div className="fmb-folder-sub">
                  {t('boardRecentActivity', { defaultValue: '近期活动' })} ·{' '}
                  {activeBucket?.count ?? 0}{' '}
                  {t('boardItemsUnit', { defaultValue: '项' })}
                </div>
              </div>

              <button
                type="button"
                className="fmb-folder-enter"
                onClick={handleEnterActiveBucket}
              >
                <span>
                  {activeBucket?.kind === 'folder'
                    ? t('boardOpenFolder', { defaultValue: '打开文件夹' })
                    : t('boardManageFiles', { defaultValue: '进入文件管理' })}
                </span>
                <ArrowRight className="size-3.5" />
              </button>
            </div>

            {/* Glowing Progress Track */}
            <div className="fmb-progress-wrap">
              <div className="fmb-progress-meta">
                <span>
                  {t('boardKbCoverage', { defaultValue: '知识库关联进度' })}
                </span>
                <span>
                  {kbCoveragePct}% ({linkedFiles.length}/{regularFiles.length})
                </span>
              </div>
              <div className="fmb-progress-track">
                <div
                  className="fmb-progress-fill"
                  style={{ width: `${Math.max(4, kbCoveragePct)}%` }}
                />
              </div>
            </div>

            {/* Recent files inside the active bucket */}
            <div className="fmb-folder-files">
              {folderDisplayFiles.length > 0 ? (
                folderDisplayFiles.map((item) => {
                  const isFolder = isFolderType(item.type);
                  const kbName = item.kbs_info?.[0]?.kb_name;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="fmb-folder-file-row"
                      onClick={() => handleOpenRecord(item)}
                    >
                      <div className="fmb-folder-file-left">
                        <span className="fmb-folder-file-icon">
                          {isFolder ? (
                            <Folder className="size-3.5" />
                          ) : (
                            <FileText className="size-3.5" />
                          )}
                        </span>
                        <div className="fmb-folder-file-info">
                          <div className="fmb-folder-file-name">
                            {item.name}
                          </div>
                          <div className="fmb-folder-file-meta">
                            {formatShortRelativeTime(
                              item.update_time || item.create_time,
                            )}
                            {!isFolder && ` · ${formatFileSize(item.size)}`}
                          </div>
                        </div>
                      </div>
                      {kbName ? (
                        <span className="fmb-folder-file-badge">{kbName}</span>
                      ) : (
                        <ArrowRight className="size-3.5 shrink-0 opacity-70" />
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="fmb-folder-empty">
                  <span>
                    {t('boardEmptyBucket', { defaultValue: '当前分类暂无文档' })}
                  </span>
                  <button
                    type="button"
                    className="fmb-folder-enter !mt-0"
                    onClick={onUploadFile}
                  >
                    <Upload className="size-3.5" />
                    <span>{t('uploadFile', { defaultValue: '上传文件' })}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT WING: RAG Status & Glowing Pill CTA */}
        <aside className="fmb-wing-panel fmb-wing-panel--right">
          <div className="fmb-side-header">
            <span className="fmb-side-title">
              {t('boardStatusOverview', { defaultValue: '状态概览' })}
            </span>
            <span className="fmb-side-sub">
              {t('boardStatusSub', { defaultValue: '索引与存储' })}
            </span>
          </div>

          <div className="fmb-table-head fmb-table-head--status">
            <span>{t('boardMetricCol', { defaultValue: '指标' })}</span>
            <span>{t('boardValueCol', { defaultValue: '统计' })}</span>
          </div>

          <div className="fmb-status-list">
            <div className="fmb-status-row">
              <span className="fmb-status-label">
                <span className="fmb-status-dot" />
                {t('boardLinkedKb', { defaultValue: '已关联知识库' })}
              </span>
              <span className="fmb-status-val">{linkedFiles.length}</span>
            </div>
            <div className="fmb-status-row">
              <span className="fmb-status-label">
                <span className="fmb-status-dot fmb-status-dot--warn" />
                {t('boardUnlinked', { defaultValue: '待关联文档' })}
              </span>
              <span className="fmb-status-val">{unlinkedFiles.length}</span>
            </div>
            <div className="fmb-status-row">
              <span className="fmb-status-label">
                <span className="fmb-status-dot fmb-status-dot--muted" />
                {t('boardFolderCount', { defaultValue: '文件夹目录' })}
              </span>
              <span className="fmb-status-val">{folderItems.length}</span>
            </div>
            <div className="fmb-status-row">
              <span className="fmb-status-label">
                <span className="fmb-status-dot fmb-status-dot--muted" />
                {t('boardStorageUsed', { defaultValue: '已用存储空间' })}
              </span>
              <span className="fmb-status-val">
                {formatFileSize(totalBytes) || '0 B'}
              </span>
            </div>
          </div>

          {/* Bottom glowing pill CTA */}
          <div className="fmb-right-actions">
            <button
              type="button"
              className="fmb-cta-ghost"
              onClick={onCreateFolder}
            >
              <FolderPlus className="size-3.5" />
              <span>{t('newFolder', { defaultValue: '新建文件夹' })}</span>
            </button>
            <button
              type="button"
              className="fmb-cta-glow"
              onClick={onUploadFile}
            >
              <Upload className="size-3.5" />
              <span>{t('uploadFile', { defaultValue: '上传文件' })}</span>
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
}
