import { IDataset } from '@/interfaces/database/dataset';
import {
  ArrowRight,
  Check,
  Database,
  FileUp,
  Layers,
  Plus,
} from 'lucide-react';
import { CSSProperties, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { countOf, formatCount } from './format';

interface OverviewCardProps {
  total: number;
  documents?: number;
  chunks?: number;
  recent: IDataset[];
  onCreate: (droppedFiles?: File[]) => void;
  flattened?: boolean;
  staggerIndex?: number;
}

export function OverviewCard({
  total,
  documents,
  chunks,
  recent,
  onCreate,
  flattened = false,
  staggerIndex = 0,
}: OverviewCardProps) {
  const { t, i18n } = useTranslation();
  const [dragOver, setDragOver] = useState(false);

  const formatTotal = (value?: number) =>
    typeof value === 'number' ? formatCount(value, i18n.language) : '—';

  const handleDragOver = useCallback((e: React.DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!dragOver) setDragOver(true);
  }, [dragOver]);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      onCreate(files.length > 0 ? files : undefined);
    },
    [onCreate],
  );

  return (
    <section
      className={`ks-overview ks-overview--right${flattened ? ' is-flattened' : ''}`}
      style={{ '--ks-card-idx': Math.min(staggerIndex, 12) } as CSSProperties}
    >
      <header className="ks-overview__head">
        <h2 className="ks-overview__title">
          <Layers className="ks-overview__icon" />
          {t('datasetStudio.overview')}
        </h2>
        <span className="ks-overview__count">
          {t('datasetStudio.overviewCount', { count: total })}
        </span>
      </header>

      <div className="ks-overview__body">
        <button
          type="button"
          className={`ks-create${dragOver ? ' is-drag-over' : ''}`}
          onClick={() => onCreate()}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <span className="ks-create__icon">
            {dragOver ? <FileUp /> : <Plus />}
          </span>
          <span className="ks-create__title">
            {dragOver ? '松开文件立即新建知识库' : '拖拽文件新建知识库'}
          </span>
          <span className="ks-create__hint">
            支持将 PDF / Word / Markdown 拖入此处，或点击快速创建
          </span>
          <span className="ks-create__cta">
            {t('datasetStudio.createAction')}
            <ArrowRight size={12} />
          </span>
        </button>

        <div className="ks-recent">
          <span className="ks-recent__label">最近更新知识库</span>
          {recent.length ? (
            (() => {
              const maxChunks = recent.reduce(
                (m, ds) => Math.max(m, countOf(ds.chunk_count)),
                0,
              );
              return recent.map((dataset) => {
                const docs = countOf(dataset.document_count);
                const chks = countOf(dataset.chunk_count);
                const barPct =
                  maxChunks > 0 ? Math.round((chks / maxChunks) * 100) : 0;
                return (
                  <div
                    className="ks-recent__item ks-recent__item--progress"
                    key={dataset.id}
                  >
                    <span className="ks-recent__glyph">
                      <Database />
                    </span>
                    <span className="ks-recent__text">
                      <span className="ks-recent__row">
                        <span className="ks-recent__name">{dataset.name}</span>
                        <span className="ks-recent__pct">
                          {formatCount(chks, i18n.language)} 块
                        </span>
                      </span>
                      <span className="ks-recent__bar">
                        <span
                          className="ks-recent__bar-fill"
                          style={{ width: `${barPct}%` }}
                        />
                      </span>
                      <span className="ks-recent__meta">
                        {formatCount(docs, i18n.language)} 文档
                      </span>
                    </span>
                    <Check className="ks-recent__check" />
                  </div>
                );
              });
            })()
          ) : (
            <span className="ks-recent__meta">
              {t('datasetStudio.recentEmpty')}
            </span>
          )}
        </div>
      </div>

      <div className="ks-overview__totals">
        <div className="ks-total">
          <span className="ks-total__value">{formatTotal(total)}</span>
          <span className="ks-total__label">
            {t('datasetStudio.totalKnowledgeBases')}
          </span>
        </div>
        <div className="ks-total">
          <span className="ks-total__value">{formatTotal(documents)}</span>
          <span className="ks-total__label">
            {t('datasetStudio.totalDocuments')}
          </span>
        </div>
        <div className="ks-total">
          <span className="ks-total__value">{formatTotal(chunks)}</span>
          <span className="ks-total__label">
            {t('datasetStudio.totalChunks')}
          </span>
        </div>
      </div>
    </section>
  );
}
