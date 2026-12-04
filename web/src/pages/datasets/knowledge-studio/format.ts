import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

dayjs.extend(relativeTime);

const SECONDS_THRESHOLD = 1e12;

export const toTimestamp = (value?: number) => {
  if (!value) {
    return undefined;
  }
  return value < SECONDS_THRESHOLD ? value * 1000 : value;
};

export const countOf = (value?: number) => value ?? 0;

export const formatCount = (value: number | undefined, locale: string) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(
    countOf(value),
  );

export const formatRelativeTime = (timestamp?: number) => {
  const value = toTimestamp(timestamp);
  return value ? dayjs(value).fromNow() : '';
};

export const formatEmbeddingModel = (model?: string) =>
  model ? model.split('@')[0] : '';

export const formatDatasetCode = (id: string) =>
  'KB-' + id.slice(0, 6).toUpperCase();
