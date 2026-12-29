import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useTestRetrieval } from '@/hooks/use-knowledge-request';
import { LucideTextSearch } from 'lucide-react';
import { t } from 'i18next';
import { useState } from 'react';
import TestingForm from './testing-form';
import { TestingResult } from './testing-result';

export default function RetrievalTesting() {
  const { loading, setValues, refetch, data, handleFilterSubmit, filterValue } =
    useTestRetrieval();

  const [count] = useState(1); // TODO: Different layouts are needed; if they are no longer required, consider deleting them.

  return (
    <Card className="ds-surface-card">
      <CardHeader className="ds-card-header">
        <header className="flex items-center gap-3.5">
          <span className="ds-title-badge shrink-0">
            <LucideTextSearch className="size-[18px]" />
          </span>
          <div>
            <CardTitle as="h1" className="text-lg font-semibold tracking-tight">
              {t('knowledgeDetails.retrievalTesting')}
            </CardTitle>

            <CardDescription className="mt-0.5 text-xs">
              {t('knowledgeDetails.testingDescription')}
            </CardDescription>
          </div>
        </header>
      </CardHeader>

      {count === 1 ? (
        <CardContent className="flex-1 overflow-hidden p-0 grid grid-rows-1 grid-cols-2 divide-x divide-border-default/60">
          <article className="ds-split-pane size-full flex-1 flex flex-col">
            <header className="px-6 pt-4 pb-2">
              <h2 className="font-semibold text-sm tracking-tight text-text-primary">
                {t('knowledgeDetails.testSetting')}
              </h2>
            </header>

            <div className="flex-1 h-0">
              <TestingForm
                loading={loading}
                setValues={setValues}
                refetch={refetch}
              />
            </div>
          </article>

          <div className="flex-1 min-w-0">
            <TestingResult
              data={data}
              loading={loading}
              filterValue={filterValue}
              handleFilterSubmit={handleFilterSubmit}
            />
          </div>
        </CardContent>
      ) : (
        <CardContent className="p-0 flex gap-2">
          <div className="flex-1">
            <TestingForm
              loading={loading}
              setValues={setValues}
              refetch={refetch}
            ></TestingForm>
            <TestingResult
              data={data}
              loading={loading}
              filterValue={filterValue}
              handleFilterSubmit={handleFilterSubmit}
            ></TestingResult>
          </div>
          <div className="flex-1">
            <TestingForm
              loading={loading}
              setValues={setValues}
              refetch={refetch}
            ></TestingForm>
            <TestingResult
              data={data}
              loading={loading}
              filterValue={filterValue}
              handleFilterSubmit={handleFilterSubmit}
            ></TestingResult>
          </div>
        </CardContent>
      )}
    </Card>
  );
}
