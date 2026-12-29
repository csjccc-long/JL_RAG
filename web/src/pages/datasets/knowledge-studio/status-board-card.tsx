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

interface StatusBoardCardProps {
  activeDataset?: IDataset;
  total: number;
  connected?: boolean;
  flattened?: boolean;
  staggerIndex?: number;
}

export function StatusBoardCard({
  activeDataset,
  total,
  connected = true,
  flattened = false,
  staggerIndex = 0,
}: StatusBoardCardProps) {
  const { i18n } = useTranslation();

  const docCount = countOf(activeDataset?.document_count);
  const chunkCount = countOf(activeDataset?.chunk_count);
  const tokenNum = countOf(
    (activeDataset as (IDataset & { token_num?: number }) | undefined)
      ?.token_num,
  );
  const isReady = activeDataset ? activeDataset.status === '1' : false;
  const isOnline = connected && isReady;

  const avgChunksPerDoc =
    docCount > 0 ? Math.round((chunkCount / docCount) * 10) / 10 : 0;
  const avgTokensPerChunk =
    chunkCount > 0 ? Math.round(tokenNum / chunkCount) : 0;

  const embdModel =
    formatEmbeddingModel(activeDataset?.embedding_model_name) ||
    formatEmbeddingModel(activeDataset?.embedding_model) ||
    '—';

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
          {isOnline ? '运行正常' : '未就绪'}
        </span>
      </header>

      <div className="ks-status-grid">
        <div className="ks-status-metric">
          <div className="ks-status-metric__head">
            <span className="ks-status-metric__label">
              {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
              索引状态
            </span>
            <span className="ks-status-metric__val">
              {isOnline ? '已就绪' : '待索引'}
            </span>
          </div>
          <div className="ks-status-metric__sub">
            当前实体：{activeDataset?.name ?? '未创建知识库'}（共 {total} 个）
          </div>
        </div>

        <div className="ks-status-metric">
          <div className="ks-status-metric__head">
            <span className="ks-status-metric__label">
              <Layers size={12} />
              切块统计
            </span>
            <span className="ks-status-metric__val">
              {formatCount(chunkCount, i18n.language)} 块 /{' '}
              {formatCount(docCount, i18n.language)} 文档
            </span>
          </div>
          <div className="ks-status-metric__sub">
            <Cpu size={11} />
            <span>
              索引模型：{embdModel} · 篇均 {avgChunksPerDoc} 块
            </span>
          </div>
        </div>

        <div className="ks-status-metric">
          <div className="ks-status-metric__head">
            <span className="ks-status-metric__label">
              <HardDrive size={12} />
              Token 规模
            </span>
            <span className="ks-status-metric__val">
              {formatCount(tokenNum, i18n.language)} Tokens
            </span>
          </div>
          <div className="ks-status-metric__sub">
            {chunkCount > 0
              ? `单块均值约 ${formatCount(avgTokensPerChunk, i18n.language)} Tokens`
              : '暂无已索引 Token 数据'}
          </div>
        </div>
      </div>
    </section>
  );
}
