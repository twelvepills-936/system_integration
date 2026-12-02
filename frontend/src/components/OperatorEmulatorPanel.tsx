import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Glass, Button } from 'glisse';
import { RefreshCw, CheckSquare, Zap, Database, AlertCircle } from 'lucide-react';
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
  { value: 'DUPLICATE_AND_OUT_OF_ORDER', label: 'DUPLICATE_AND_OUT_OF_ORDER', hint: 'D04: дубль + более старый ответ приходит последним' },
];

export function OperatorEmulatorPanel({ mode, onSelectTask }: Props) {
  const queryClient = useQueryClient();

  const queueQuery = useQuery({
    queryKey: ['operator-queue'],
    queryFn: () => apiFetch<{ items: Task[]; total: number }>('/api/v1/operator/queue'),
    enabled: mode === 'queue',
    refetchInterval: 2000,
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

  return (
    <div className="space-y-6">
      <Glass className="rounded-2xl border border-white/15 bg-white/5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-400" />
              Управление внешним эмулятором (D08)
            </h2>
            <p className="text-xs text-slate-400">
              Переключайте режим сбоев эмулятора, чтобы вживую проверить поведение системы и сверку.
            </p>
          </div>
          <Button onClick={() => seedMut.mutate()} disabled={seedMut.isPending}>
            <span className="inline-flex items-center gap-1.5 text-xs">
              <Database className="h-3.5 w-3.5" />
              {seedMut.isPending ? 'Загрузка...' : 'Загрузить 5 000 демо-записей'}
            </span>
          </Button>
        </div>

        {seedMut.data && (
          <div className="mb-4 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            Загружено {seedMut.data.seeded_count} записей за {seedMut.data.duration_ms} мс.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {CHAOS_MODES.map((c) => {
            const active = chaosQuery.data?.mode === c.value;
            return (
              <button
                key={c.value}
                type="button"
                onClick={() => setChaosMut.mutate(c.value)}
                className={`text-left rounded-xl border p-3 transition ${
                  active
                    ? 'border-sky-400 bg-sky-500/20 text-white'
                    : 'border-white/10 bg-slate-900/50 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="font-mono text-xs font-semibold">{c.label}</div>
                <div className="mt-1 text-[11px] text-slate-400">{c.hint}</div>
              </button>
            );
          })}
        </div>
      </Glass>

      {mode === 'queue' && (
        <Glass className="rounded-2xl border border-white/15 bg-white/5 p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-white">
              Очередь проблем интеграции ({queueQuery.data?.total ?? 0})
            </h2>
          </div>
          <div tabIndex={0} role="region" aria-label="Очередь оператора" className="table-wrapper rounded-xl border border-white/10">
            <table className="si-table text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="p-3">Задание</th>
                  <th className="p-3">Статус</th>
                  <th className="p-3">Попытки</th>
                  <th className="p-3">Последняя ошибка</th>
                  <th className="p-3 text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {queueQuery.data?.items.map((t) => (
                  <tr key={t.id} className="hover:bg-white/5">
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => onSelectTask(t.id)}
                        className="font-medium text-sky-300 hover:underline text-left"
                      >
                        {t.title}
                      </button>
                      <div className="font-mono text-[10px] text-slate-500">{t.id}</div>
                    </td>
                    <td className="p-3">
                      <TechnicalStatusBadge status={t.delivery_status} />
                    </td>
                    <td className="p-3 font-mono">{t.retry_count}</td>
                    <td className="p-3 max-w-xs truncate text-rose-300">{t.last_error || '—'}</td>
                    <td className="p-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => retryMut.mutate(t.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/15 px-2.5 py-1 text-sky-200 hover:bg-sky-500/25"
                      >
                        <RefreshCw className="h-3 w-3" /> Повторить
                      </button>
                      <button
                        type="button"
                        onClick={() => closeMut.mutate(t.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-purple-400/30 bg-purple-500/15 px-2.5 py-1 text-purple-200 hover:bg-purple-500/25"
                      >
                        <CheckSquare className="h-3 w-3" /> Считать выполненным
                      </button>
                    </td>
                  </tr>
                ))}
                {queueQuery.data?.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-slate-400">
                      Проблемных заданий в очереди нет.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Glass>
      )}

      {mode === 'reconciliation' && (
        <Glass className="rounded-2xl border border-white/15 bg-white/5 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-white">
                Сверка двух систем: Приложение vs Эмулятор (D07 / D08)
              </h2>
              <p className="text-xs text-slate-400">
                Независимый счётчик бизнес-исполнений в эмуляторе подтверждает отсутствие двойного выполнения.
              </p>
            </div>
            {recQuery.data && (
              <div className="flex gap-3 text-xs">
                <div className="rounded-xl border border-white/10 bg-slate-900/60 px-3 py-2">
                  Исполнений в эмуляторе: <strong>{recQuery.data.emulator_summary.total_business_operations}</strong>
                </div>
                <div
                  className={`rounded-xl border px-3 py-2 ${
                    recQuery.data.emulator_summary.duplicate_executions === 0
                      ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-400/40 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  Дублей исполнения (D03): <strong>{recQuery.data.emulator_summary.duplicate_executions}</strong>
                </div>
              </div>
            )}
          </div>

          {recQuery.error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4" />
              {(recQuery.error as Error).message}
            </div>
          )}

          <div tabIndex={0} role="region" aria-label="Таблица сверки" className="table-wrapper rounded-xl border border-white/10">
            <table className="si-table text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="p-3">Задание</th>
                  <th className="p-3">Статус в приложении</th>
                  <th className="p-3">Факт. результат</th>
                  <th className="p-3">В эмуляторе</th>
                  <th className="p-3">Исполнений / Запросов</th>
                  <th className="p-3">Расхождение</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {recQuery.data?.items.map((item) => (
                  <tr key={item.task_id} className="hover:bg-white/5">
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => onSelectTask(item.task_id)}
                        className="font-medium text-sky-300 hover:underline text-left"
                      >
                        {item.title}
                      </button>
                    </td>
                    <td className="p-3 font-mono">{item.app_delivery_status}</td>
                    <td className="p-3">{item.has_actual_result ? 'Да' : 'Нет'}</td>
                    <td className="p-3">{item.in_emulator ? item.emulator_status : 'Нет'}</td>
                    <td className="p-3 font-mono">
                      {item.emulator_execution_count} / {item.emulator_received_operations}
                    </td>
                    <td className="p-3">
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                          item.discrepancy === 'MATCHED'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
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
        </Glass>
      )}
    </div>
  );
}
