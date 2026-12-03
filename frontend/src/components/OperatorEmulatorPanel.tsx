import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { RefreshCw, CheckSquare, Zap, Database, AlertCircle, Play } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ChaosMode, ReconciliationItem, Task } from '../types';
import { TechnicalStatusBadge } from './StatusBadge';

interface Props {
  mode: 'queue' | 'reconciliation';
  onSelectTask: (id: string) => void;
}

const CHAOS_MODES: { value: ChaosMode; label: string; hint: string }[] = [
  { value: 'NORMAL', label: 'NORMAL', hint: 'Штатный приём и быстрый callback' },
  { value: 'UNAVAILABLE', label: 'UNAVAILABLE (503)', hint: 'Сервис недоступен, бесконечный retry' },
  { value: 'DROP_RESPONSE_AFTER_EXEC', label: 'DROP_RESPONSE_AFTER_EXEC', hint: 'D03: исполняет, но теряет ответ (504)' },
  { value: 'TRANSIENT_ERROR', label: 'TRANSIENT_ERROR (502)', hint: 'Временная ошибка шлюза' },
  { value: 'PERMANENT_ERROR', label: 'PERMANENT_ERROR (422)', hint: 'D05: отвергнуто, попадает в очередь оператора' },
  { value: 'DELAY_RESULT', label: 'DELAY_RESULT', hint: 'Приём сразу, результат с задержкой 2.5с' },
  { value: 'DUPLICATE_AND_OUT_OF_ORDER', label: 'DUPLICATE_AND_OUT_OF_ORDER', hint: 'D04: дубль + старый ответ приходит последним' },
];

export function OperatorEmulatorPanel({ mode, onSelectTask }: Props) {
  const queryClient = useQueryClient();
  const [demoNotice, setDemoNotice] = useState<string | null>(null);

  const queueQuery = useQuery({
    queryKey: ['operator-queue'],
    queryFn: () => apiFetch<{ items: Task[]; total: number }>('/api/v1/operator/queue'),
    enabled: mode === 'queue',
    refetchInterval: 2500,
  });

  const chaosQuery = useQuery({
    queryKey: ['emulator-chaos'],
    queryFn: () => apiFetch<{ mode: ChaosMode; delay_ms: number }>('/emulator-api/v1/chaos'),
    refetchInterval: 3000,
  });

  const recQuery = useQuery({
    queryKey: ['reconciliation'],
    queryFn: () =>
      apiFetch<{
        emulator_summary: { total_business_operations: number; duplicate_executions: number };
        discrepancy_counts: Record<string, number>;
        items: ReconciliationItem[];
      }>('/api/v1/reconciliation'),
    enabled: mode === 'reconciliation',
    refetchInterval: 3000,
  });

  const setChaosMut = useMutation({
    mutationFn: (newMode: ChaosMode) =>
      apiFetch('/emulator-api/v1/chaos', {
        method: 'PUT',
        body: JSON.stringify({ mode: newMode, delay_ms: 2500 }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['emulator-chaos'] }),
  });

  const retryMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/operator/tasks/${id}/retry`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['operator-queue'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const closeMut = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/operator/tasks/${id}/close`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Снято оператором из очереди (D06)' }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['operator-queue'] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['completed-report'] });
    },
  });

  const seedMut = useMutation({
    mutationFn: () =>
      apiFetch<{ seeded_count: number; duration_ms: number }>('/api/v1/demo/seed', {
        method: 'POST',
        body: JSON.stringify({ count: 5000 }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['completed-report'] });
    },
  });

  const runDemoScenario = async (scenario: 'D03' | 'D04' | 'D05') => {
    const key = crypto.randomUUID ? crypto.randomUUID() : `demo-${Date.now()}`;
    if (scenario === 'D03') {
      await setChaosMut.mutateAsync('DROP_RESPONSE_AFTER_EXEC');
      const res = await apiFetch<{ task: Task }>('/api/v1/tasks', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ title: 'Демо D03: Потеря ответа после исполнения', payload: { demo: 'D03' } }),
      });
      setDemoNotice(`Создано задание ${res.task.id} в режиме DROP_RESPONSE_AFTER_EXEC. Переключите на NORMAL и проверьте сверку (execution_count=1).`);
      onSelectTask(res.task.id);
    } else if (scenario === 'D04') {
      await setChaosMut.mutateAsync('DUPLICATE_AND_OUT_OF_ORDER');
      const res = await apiFetch<{ task: Task }>('/api/v1/tasks', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ title: 'Демо D04: Дубли и порядок результатов', payload: { demo: 'D04' } }),
      });
      setDemoNotice(`Создано задание ${res.task.id} в режиме DUPLICATE_AND_OUT_OF_ORDER. Через 2 сек откройте детали — последний пришедший ответ победит.`);
      onSelectTask(res.task.id);
    } else {
      const res = await apiFetch<{ task: Task }>('/api/v1/tasks', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ title: 'Демо D05: Отвергнутая заявка (422)', payload: { force_error: 'PERMANENT' } }),
      });
      setDemoNotice(`Создано задание ${res.task.id} с ошибкой 422 — оно попадёт в очередь оператора без авторетраев.`);
    }
    queryClient.invalidateQueries({ queryKey: ['operator-queue'] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      className="space-y-6"
    >
      <section className="surface-card surface-card-interactive p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-500 shrink-0" />
              Управление внешним эмулятором (D08) и демо-сценарии
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Переключайте режим сбоев эмулятора или запускайте готовые сценарии проверки в 1 клик.
            </p>
          </div>
          <button
            type="button"
            onClick={() => seedMut.mutate()}
            disabled={seedMut.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer shrink-0"
          >
            <Database className="h-3.5 w-3.5 text-slate-500" />
            {seedMut.isPending ? 'Загрузка...' : 'Загрузить 5 000 демо-записей'}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => runDemoScenario('D03')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <Play className="h-3 w-3 text-blue-600" />
            Демо D03: Потеря ответа
          </button>
          <button
            type="button"
            onClick={() => runDemoScenario('D04')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <Play className="h-3 w-3 text-blue-600" />
            Демо D04: Дубль и порядок
          </button>
          <button
            type="button"
            onClick={() => runDemoScenario('D05')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <Play className="h-3 w-3 text-blue-600" />
            Демо D05: Ошибка 422 в очередь
          </button>
        </div>

        {demoNotice && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900 break-words">
            {demoNotice}
          </div>
        )}

        {seedMut.data && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 tabular-nums">
            Загружено {seedMut.data.seeded_count} записей за {seedMut.data.duration_ms} мс.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {CHAOS_MODES.map((c) => {
            const active = chaosQuery.data?.mode === c.value;
            return (
              <button
                key={c.value}
                type="button"
                onClick={() => setChaosMut.mutate(c.value)}
                className={`text-left rounded-lg border p-3.5 transition-colors cursor-pointer min-w-0 ${
                  active
                    ? 'border-blue-600 bg-blue-50/70 text-slate-900 ring-1 ring-blue-600/20'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50/70'
                }`}
              >
                <div className="font-mono text-xs font-semibold truncate" title={c.label}>
                  {c.label}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 leading-snug">{c.hint}</div>
              </button>
            );
          })}
        </div>
      </section>

      {mode === 'queue' && (
        <section className="surface-card surface-card-interactive p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 tabular-nums">
              Очередь проблем интеграции ({queueQuery.data?.total ?? 0})
            </h2>
          </div>
          <div tabIndex={0} role="region" aria-label="Очередь оператора" className="table-wrapper rounded-lg border border-slate-200">
            <table className="si-table text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="px-4 py-3 font-medium">Задание</th>
                  <th className="px-4 py-3 font-medium">Статус</th>
                  <th className="px-4 py-3 font-medium">Попытки</th>
                  <th className="px-4 py-3 font-medium">Последняя ошибка</th>
                  <th className="px-4 py-3 font-medium text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {queueQuery.data?.items.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 max-w-[260px]">
                      <button
                        type="button"
                        onClick={() => onSelectTask(t.id)}
                        title={t.title}
                        className="font-medium text-slate-900 hover:text-blue-600 text-left cursor-pointer truncate block max-w-full"
                      >
                        {t.title}
                      </button>
                      <div className="font-mono text-[10px] text-slate-400 truncate">{t.id}</div>
                    </td>
                    <td className="px-4 py-3">
                      <TechnicalStatusBadge status={t.delivery_status} />
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 tabular-nums">{t.retry_count}</td>
                    <td className="px-4 py-3 max-w-xs truncate text-rose-700" title={t.last_error || ''}>
                      {t.last_error || '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex gap-2">
                        <button
                          type="button"
                          onClick={() => retryMut.mutate(t.id)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3 text-blue-600" /> Повторить
                        </button>
                        <button
                          type="button"
                          onClick={() => closeMut.mutate(t.id)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100 cursor-pointer"
                        >
                          <CheckSquare className="h-3 w-3" /> Считать выполненным
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {queueQuery.data?.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-400">
                      Проблемных заданий в очереди нет.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {mode === 'reconciliation' && (
        <section className="surface-card surface-card-interactive p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900">
                Сверка двух систем: Приложение vs Эмулятор (D07 / D08)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Независимый счётчик бизнес-исполнений в эмуляторе подтверждает отсутствие двойного выполнения.
              </p>
            </div>
            {recQuery.data && (
              <div className="flex flex-wrap gap-3 text-xs tabular-nums shrink-0">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-slate-700">
                  Исполнений в эмуляторе: <strong className="text-slate-900">{recQuery.data.emulator_summary.total_business_operations}</strong>
                </div>
                <div
                  className={`rounded-lg border px-3 py-1.5 ${
                    recQuery.data.emulator_summary.duplicate_executions === 0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  Дублей исполнения (D03): <strong>{recQuery.data.emulator_summary.duplicate_executions}</strong>
                </div>
              </div>
            )}
          </div>

          {recQuery.error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {(recQuery.error as Error).message}
            </div>
          )}

          <div tabIndex={0} role="region" aria-label="Таблица сверки" className="table-wrapper rounded-lg border border-slate-200">
            <table className="si-table text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="px-4 py-3 font-medium">Задание</th>
                  <th className="px-4 py-3 font-medium">Статус в приложении</th>
                  <th className="px-4 py-3 font-medium">Факт. результат</th>
                  <th className="px-4 py-3 font-medium">В эмуляторе</th>
                  <th className="px-4 py-3 font-medium">Исполнений / Запросов</th>
                  <th className="px-4 py-3 font-medium">Расхождение</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {recQuery.data?.items.map((item) => (
                  <tr key={item.task_id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 max-w-[260px]">
                      <button
                        type="button"
                        onClick={() => onSelectTask(item.task_id)}
                        title={item.title}
                        className="font-medium text-slate-900 hover:text-blue-600 text-left cursor-pointer truncate block max-w-full"
                      >
                        {item.title}
                      </button>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700">{item.app_delivery_status}</td>
                    <td className="px-4 py-3 text-slate-700">{item.has_actual_result ? 'Да' : 'Нет'}</td>
                    <td className="px-4 py-3 text-slate-700">{item.in_emulator ? item.emulator_status : 'Нет'}</td>
                    <td className="px-4 py-3 font-mono text-slate-700 tabular-nums">
                      {item.emulator_execution_count} / {item.emulator_received_operations}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 font-mono text-[11px] whitespace-nowrap ${
                          item.discrepancy === 'MATCHED'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-amber-200 bg-amber-50 text-amber-700'
                        }`}
                      >
                        {item.discrepancy}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </motion.div>
  );
}
