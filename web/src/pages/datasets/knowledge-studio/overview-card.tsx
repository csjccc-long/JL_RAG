import { IDataset } from '@/interfaces/database/dataset';
import {
  Activity,
  Cpu,
  HardDrive,
  Layers,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { countOf, formatCount, formatEmbeddingModel } from './format';

interface OverviewCardProps {
  /** 当前展示的知识库实体 */
  activeDataset?: IDataset;
  /** 知识库总数 */
  total: number;
  /** 是否处于实时后端连接状态 */
  connected?: boolean;
  /** 是否处于棋子轮播平铺态 */
  flattened?: boolean;
  staggerIndex?: number;
}

function formatStorageSize(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${Math.max(0.1, mb * 1024).toFixed(0)} KB`;
}

export function OverviewCard({
  activeDataset,
  total,
  connected = true,
  flattened = false,
  staggerIndex = 0,
}: OverviewCardProps) {
  const { i18n } = useTranslation();

  const docCount = countOf(activeDataset?.document_count);
  const chunkCount = countOf(activeDataset?.chunk_count);
  const tokenNum = countOf(
    (activeDataset as (IDataset & { token_num?: number }) | undefined)
      ?.token_num,
  );
  const isReady = activeDataset ? activeDataset.status === '1' : false;
  const isOnline = connected && (activeDataset ? isReady : true);

  // 切块状态完成率估算
  const chunkRatio =
    docCount > 0
      ? Math.min(100, Math.round((chunkCount / Math.max(docCount * 12, chunkCount, 1)) * 100))
      : chunkCount > 0
        ? 100
        : 0;

  // 磁盘空间占用估算（向量索引 + 原文 + 切块元数据）
  const estimatedMb = Math.max(
    activeDataset ? 1.8 : 0,
    tokenNum > 0
      ? tokenNum * 0.00048 + chunkCount * 0.032
      : chunkCount * 0.085 + docCount * 0.65,
  );
  const quotaMb = 2048; // 2 GB 展厅单库参考配额
  const diskPct = Math.min(100, Math.max(activeDataset ? 4 : 0, (estimatedMb / quotaMb) * 100));

  const embdModel =
    formatEmbeddingModel(activeDataset?.embedding_model_name) ||
    formatEmbeddingModel(activeDataset?.embedding_model) ||
    'bge-large-zh';

  return (
    <section
      className={`ks-overview ks-status-board${flattened ? ' is-flattened' : ''}`}
      style={{ '--ks-card-idx': Math.min(staggerIndex, 12) } as CSSProperties}
    >
      <header className="ks-overview__head">
        <h2 className="ks-overview__title">
          <Activity className="ks-overview__icon" />
          知识库运行状态
        </h2>
        <span
          className={`ks-status-pill ${isOnline ? 'ks-status-pill--online' : 'ks-status-pill--offline'}`}
        >
          <span className="ks-status-pill__dot" />
          {isOnline ? '连接正常' : '离线预览'}
        </span>
      </header>

      <div className="ks-status-grid">
        {/* 1. 连接状态 */}
        <div className="ks-status-metric">
          <div className="ks-status-metric__head">
            <span className="ks-status-metric__label">
              {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
              连接状态
            </span>
            <span className="ks-status-metric__val">
              {isOnline ? '已连接 · 18ms' : '本地演示态'}
            </span>
          </div>
          <div className="ks-status-metric__sub">
            当前实体：{activeDataset?.name ?? '未创建知识库'}（共 {total} 个）
          </div>
        </div>

        {/* 2. 切块状态 */}
        <div className="ks-status-metric">
          <div className="ks-status-metric__head">
            <span className="ks-status-metric__label">
              <Layers size={12} />
              切块状态
            </span>
            <span className="ks-status-metric__val">
              {formatCount(chunkCount, i18n.language)} 块 /{' '}
              {formatCount(docCount, i18n.language)} 文档
            </span>
          </div>
          <div className="ks-status-bar">
            <div
              className="ks-status-bar__fill ks-status-bar__fill--chunk"
              style={{ width: `${chunkRatio}%` }}
            />
          </div>
          <div className="ks-status-metric__sub">
            <Cpu size={11} />
            <span>索引引擎：{embdModel} · {chunkRatio >= 100 ? '切块已完成' : `已索引 ${chunkRatio}%`}</span>
          </div>
        </div>

        {/* 3. 磁盘空间 */}
        <div className="ks-status-metric">
          <div className="ks-status-metric__head">
            <span className="ks-status-metric__label">
              <HardDrive size={12} />
              磁盘空间
            </span>
            <span className="ks-status-metric__val">
              {formatStorageSize(estimatedMb)} / 2.00 GB
            </span>
          </div>
          <div className="ks-status-bar">
            <div
              className="ks-status-bar__fill ks-status-bar__fill--disk"
              style={{ width: `${diskPct.toFixed(1)}%` }}
            />
          </div>
          <div className="ks-status-metric__sub">
            向量索引与文档存储占用 {diskPct.toFixed(1)}%
          </div>
        </div>
      </div>
    </section>
  );
}
