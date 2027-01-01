import searchService from '@/services/search-service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface ISearchHistoryRecord {
  id: string;
  search_id: string;
  query: string;
  summary_answer?: string;
  total_chunks?: number;
  summary_enabled?: boolean;
  create_time: number;
  update_time: number;
}

const STORAGE_PREFIX = 'zl_search_history_v1:';
const MAX_LOCAL_RECORDS = 60;

function readLocalCache(searchId?: string): ISearchHistoryRecord[] {
  if (!searchId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${searchId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalCache(searchId: string | undefined, records: ISearchHistoryRecord[]) {
  if (!searchId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${searchId}`,
      JSON.stringify(records.slice(0, MAX_LOCAL_RECORDS)),
    );
  } catch {
    // 忽略存储空间不足等异常
  }
}

function upsertLocalRecord(
  list: ISearchHistoryRecord[],
  record: ISearchHistoryRecord,
): ISearchHistoryRecord[] {
  const normalized = record.query.trim();
  const filtered = list.filter(
    (item) => item.id !== record.id && item.query.trim() !== normalized,
  );
  return [record, ...filtered].slice(0, MAX_LOCAL_RECORDS);
}

export function useSearchHistory(searchId?: string) {
  const queryClient = useQueryClient();
  const [localRecords, setLocalRecords] = useState<ISearchHistoryRecord[]>(() =>
    readLocalCache(searchId),
  );
  const localRecordsRef = useRef<ISearchHistoryRecord[]>(localRecords);
  localRecordsRef.current = localRecords;

  useEffect(() => {
    const cached = readLocalCache(searchId);
    setLocalRecords(cached);
    localRecordsRef.current = cached;
  }, [searchId]);

  const queryKey = useMemo(
    () => ['searchHistory', searchId] as const,
    [searchId],
  );

  const { data: remoteRecords, isLoading } = useQuery<ISearchHistoryRecord[]>({
    queryKey,
    enabled: Boolean(searchId),
    queryFn: async () => {
      const { data } = await searchService.getSearchHistory({
        search_id: searchId,
        limit: MAX_LOCAL_RECORDS,
      });
      if (data?.code === 0 && Array.isArray(data?.data?.records)) {
        const list = data.data.records as ISearchHistoryRecord[];
        writeLocalCache(searchId, list);
        return list;
      }
      return readLocalCache(searchId);
    },
    staleTime: 0,
  });

  const records = remoteRecords ?? localRecords;

  const saveRecord = useCallback(
    async (payload: {
      id?: string;
      query: string;
      summary_answer?: string;
      total_chunks?: number;
      summary_enabled?: boolean;
    }): Promise<ISearchHistoryRecord | null> => {
      const trimmed = payload.query.trim();
      if (!searchId || !trimmed) return null;

      const now = Date.now();
      const optimistic: ISearchHistoryRecord = {
        id: payload.id || `local_${now}`,
        search_id: searchId,
        query: trimmed,
        summary_answer: payload.summary_answer,
        total_chunks: payload.total_chunks ?? 0,
        summary_enabled: payload.summary_enabled ?? false,
        create_time: now,
        update_time: now,
      };

      const baseList =
        queryClient.getQueryData<ISearchHistoryRecord[]>(queryKey) ??
        localRecordsRef.current;
      const nextOptimistic = upsertLocalRecord(baseList, optimistic);
      setLocalRecords(nextOptimistic);
      writeLocalCache(searchId, nextOptimistic);
      queryClient.setQueryData(queryKey, nextOptimistic);

      try {
        const { data } = await searchService.saveSearchHistory({
          search_id: searchId,
          id:
            payload.id && !payload.id.startsWith('local_')
              ? payload.id
              : undefined,
          query: trimmed,
          summary_answer: payload.summary_answer,
          total_chunks: payload.total_chunks,
          summary_enabled: payload.summary_enabled,
        });
        if (data?.code === 0 && data?.data?.id) {
          const saved = data.data as ISearchHistoryRecord;
          const synced = upsertLocalRecord(
            (
              queryClient.getQueryData<ISearchHistoryRecord[]>(queryKey) ??
              nextOptimistic
            ).filter((item) => item.id !== optimistic.id),
            saved,
          );
          setLocalRecords(synced);
          writeLocalCache(searchId, synced);
          queryClient.setQueryData(queryKey, synced);
          return saved;
        }
      } catch {
        // 后端不可用时保留本地记录兜底
      }
      return optimistic;
    },
    [queryClient, queryKey, searchId],
  );

  const deleteRecord = useCallback(
    async (recordId: string) => {
      if (!searchId || !recordId) return;
      const current =
        queryClient.getQueryData<ISearchHistoryRecord[]>(queryKey) ??
        localRecordsRef.current;
      const next = current.filter((item) => item.id !== recordId);
      setLocalRecords(next);
      writeLocalCache(searchId, next);
      queryClient.setQueryData(queryKey, next);

      if (!recordId.startsWith('local_')) {
        try {
          await searchService.deleteSearchHistory({
            search_id: searchId,
            record_id: recordId,
          });
        } catch {
          // 忽略网络错误
        }
      }
    },
    [queryClient, queryKey, searchId],
  );

  const clearAllRecords = useCallback(async () => {
    if (!searchId) return;
    setLocalRecords([]);
    writeLocalCache(searchId, []);
    queryClient.setQueryData(queryKey, []);
    try {
      await searchService.deleteSearchHistory({
        search_id: searchId,
        clear_all: 'true',
      });
    } catch {
      // 忽略网络错误
    }
  }, [queryClient, queryKey, searchId]);

  return {
    records,
    loading: isLoading,
    saveRecord,
    deleteRecord,
    clearAllRecords,
  };
}
