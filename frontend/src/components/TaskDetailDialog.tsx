import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { X, RefreshCw, CheckSquare, CheckCircle2, Clock } from 'lucide-react';
import { apiFetch } from '../api/client';
import { AuditLog, DispatchOperation, IncomingResult, Role, Task } from '../types';
import { InitiatorStatusBadge, TechnicalStatusBadge } from './StatusBadge';

interface Props {
  taskId: string | null;
  userRole: Role;
  onClose: () => void;
}

interface TaskDetailResponse {
  task: Task;
  dispatch_operations?: DispatchOperation[];
  incoming_results?: IncomingResult[];
  audit_logs?: AuditLog[];
}

export function TaskDetailDialog({ taskId, userRole, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const [closeNote, setCloseNote] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (taskId && !dialog.open) {
      dialog.showModal();
    } else if (!taskId && dialog.open) {
      dialog.close();
    }
  }, [taskId]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['task-detail', taskId],
    queryFn: () => apiFetch<TaskDetailResponse>(`/api/v1/tasks/${taskId}`),
    enabled: Boolean(taskId),
    refetchInterval: taskId ? 2500 : false,
  });

  const retryMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/operator/tasks/${taskId}/retry`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['task-detail', taskId] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['operator-queue'] });
    },
  });

  const closeMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/operator/tasks/${taskId}/close`, {
        method: 'POST',
        body: JSON.stringify({ note: closeNote || 'Закрыто оператором вручную (D06)' }),
      }),
    onSuccess: () => {
      setCloseNote('');
      queryClient.invalidateQueries({ queryKey: ['task-detail', taskId] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['operator-queue'] });
      queryClient.invalidateQueries({ queryKey: ['completed-report'] });
    },
  });

  const isPrivileged = userRole === 'OPERATOR' || userRole === 'MANAGER';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="task-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="p-6 sm:p-8 space-y-6 max-h-[86dvh] overflow-y-auto overflow-x-hidden">
        <div className="flex items-start justify-between gap-4 border-b border-white/12 pb-5">
          <div className="min-w-0">
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#e9c46a]">
              TASK // DETAIL
            </span>
            <h1 id="task-dialog-title" className="font-display mt-1.5 text-lg sm:text-xl font-bold text-[#f2e5c6] break-words">
              {data?.task.title || 'Детали задания'}
            </h1>
            {data?.task && (
              <p className="mt-1.5 font-mono text-xs text-[#a8a49c] break-all">
                business_key: {data.task.id}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно"
            className="shrink-0 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/[0.04] text-[#f2efe9] hover:border-[#e9c46a] hover:text-[#e9c46a] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading && <p className="text-sm text-[#a8a49c]">Загрузка данных...</p>}
        {error && <p className="text-sm text-rose-300">{(error as Error).message}</p>}

        {data?.task && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl border border-white/12 bg-white/[0.03] p-4 sm:p-5 text-sm">
              <div className="min-w-0">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">Статус для инициатора (D02)</div>
                <div className="mt-2">
                  <InitiatorStatusBadge task={data.task} />
                </div>
              </div>
              <div className="min-w-0">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">Фактический результат внешней системы</div>
                <div className="mt-2 flex items-center gap-1.5 text-xs font-medium">
                  {data.task.has_actual_result ? (
                    <span className="inline-flex items-center gap-1.5 text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      Получен ({data.task.actual_result_status})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[#a8a49c]">
                      <Clock className="h-4 w-4 text-[#a8a49c]" />
                      Результат ещё не поступал
                    </span>
                  )}
                </div>
              </div>
              {isPrivileged && (
                <>
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">Внутренний статус доставки</div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <TechnicalStatusBadge status={data.task.delivery_status} />
                      <span className="text-xs text-[#a8a49c] tabular-nums">попыток: {data.task.retry_count}</span>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">Idempotency-Key (D01)</div>
                    <div className="mt-2 font-mono text-xs text-[#f2efe9] break-all">
                      {data.task.idempotency_key}
                    </div>
                  </div>
                </>
              )}
            </div>

            {data.task.has_actual_result && data.task.actual_result_payload && (
              <div className="rounded-2xl border border-emerald-400/25 bg-emerald-400/5 p-4">
                <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-300">
                  Актуальный результат (последний пришедший по D04)
                </div>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-[#090b11] p-3 text-xs text-emerald-200 border border-white/10">
                  {JSON.stringify(data.task.actual_result_payload, null, 2)}
                </pre>
              </div>
            )}

            {data.task.last_error && isPrivileged && (
              <div className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-xs text-rose-200 break-words">
                <strong className="text-rose-100">Последняя ошибка:</strong> {data.task.last_error}
              </div>
            )}

            {isPrivileged && (
              <div className="rounded-2xl border border-white/12 bg-white/[0.02] p-4 sm:p-5 space-y-3">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#e9c46a]">
                  Действия оператора (D05 / D06)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => retryMut.mutate()}
                    disabled={retryMut.isPending || data.task.delivery_status === 'MANUALLY_CLOSED'}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#4c6ef5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5c7cfa] disabled:opacity-45 cursor-pointer transition-colors"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Повторить вручную (новый operation_id)
                  </button>
                </div>
                {data.task.delivery_status !== 'MANUALLY_CLOSED' && (
                  <div className="flex flex-col sm:flex-row gap-2.5 pt-3 border-t border-white/10">
                    <input
                      type="text"
                      value={closeNote}
                      onChange={(e) => setCloseNote(e.target.value)}
                      placeholder="Причина закрытия (необязательно)..."
                      className="flex-1 rounded-full border border-white/15 bg-[#090b11] px-4 py-2 text-xs text-[#f2efe9] placeholder:text-[#a8a49c]/60 focus:border-[#748ffc] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => closeMut.mutate()}
                      disabled={closeMut.isPending}
                      className="inline-flex items-center justify-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-400/10 px-4 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-400/20 disabled:opacity-45 cursor-pointer shrink-0 transition-colors"
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      Считать выполненным
                    </button>
                  </div>
                )}
              </div>
            )}

            {isPrivileged && data.dispatch_operations && (
              <div className="space-y-2.5">
                <h2 className="font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">
                  Попытки отправки (D04: новый operation_id на каждый запрос)
                </h2>
                <div className="space-y-1.5">
                  {data.dispatch_operations.map((op) => (
                    <div
                      key={op.operation_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-2.5 text-xs"
                    >
                      <div className="font-mono text-[#f2efe9]/85 break-all min-w-0">
                        #{op.attempt_number} [{op.trigger_type}] · {op.operation_id}
                      </div>
                      <span className="shrink-0 rounded-md border border-white/15 bg-[#090b11] px-2 py-0.5 font-mono text-[11px] text-[#f2e5c6]">
                        {op.status} {op.http_status ? `(${op.http_status})` : ''}
                      </span>
                    </div>
                  ))}
                  {data.dispatch_operations.length === 0 && (
                    <p className="text-xs text-[#a8a49c]">Попыток отправки ещё не было.</p>
                  )}
                </div>
              </div>
            )}

            {isPrivileged && data.incoming_results && data.incoming_results.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">
                  Входящие результаты (последний пришедший актуален по D04)
                </h2>
                <div className="space-y-1.5">
                  {data.incoming_results.map((res) => (
                    <div
                      key={res.id}
                      className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                        res.applied_as_current
                          ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'
                          : 'border-white/10 bg-white/[0.02] text-[#a8a49c]'
                      }`}
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-mono">
                          {res.external_message_id} · {res.result_status}
                          {res.is_duplicate && ' [DUPLICATE]'}
                          {res.applied_as_current && ' [CURRENT]'}
                        </span>
                        <span className="tabular-nums">
                          ext_created: {new Date(res.external_created_at).toLocaleTimeString()} · received:{' '}
                          {new Date(res.received_at).toLocaleTimeString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {isPrivileged && data.audit_logs && data.audit_logs.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">
                  Журнал аудита (D06 / D07)
                </h2>
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {data.audit_logs.map((log) => (
                    <div key={log.id} className="rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-2 text-xs text-[#f2efe9]/85">
                      <span className="font-mono font-medium text-[#748ffc]">{log.action}</span>{' '}
                      <span className="text-[#a8a49c]">({log.actor_role})</span> ·{' '}
                      <span className="text-[#a8a49c] tabular-nums">{new Date(log.created_at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
