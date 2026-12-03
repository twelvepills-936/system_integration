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
      <div className="p-6 space-y-5 max-h-[86vh] overflow-y-auto overflow-x-hidden">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="min-w-0">
            <h1 id="task-dialog-title" className="text-base font-semibold text-slate-900 break-words">
              {data?.task.title || 'Детали задания'}
            </h1>
            {data?.task && (
              <p className="mt-1 font-mono text-xs text-slate-500 break-all">
                business_key: {data.task.id}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно"
            className="shrink-0 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading && <p className="text-sm text-slate-500">Загрузка данных...</p>}
        {error && <p className="text-sm text-rose-600">{(error as Error).message}</p>}

        {data?.task && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-500">Статус для инициатора (D02)</div>
                <div className="mt-1.5">
                  <InitiatorStatusBadge task={data.task} />
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-500">Фактический результат внешней системы</div>
                <div className="mt-1.5 flex items-center gap-1.5 text-xs font-medium">
                  {data.task.has_actual_result ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      Получен ({data.task.actual_result_status})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <Clock className="h-4 w-4 text-slate-400" />
                      Результат ещё не поступал
                    </span>
                  )}
                </div>
              </div>
              {isPrivileged && (
                <>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Внутренний статус доставки</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <TechnicalStatusBadge status={data.task.delivery_status} />
                      <span className="text-xs text-slate-500 tabular-nums">попыток: {data.task.retry_count}</span>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Idempotency-Key (D01)</div>
                    <div className="mt-1.5 font-mono text-xs text-slate-700 break-all">
                      {data.task.idempotency_key}
                    </div>
                  </div>
                </>
              )}
            </div>

            {data.task.has_actual_result && data.task.actual_result_payload && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
                  Актуальный результат (последний пришедший по D04)
                </div>
                <pre className="mt-2 overflow-x-auto text-xs text-emerald-950">
                  {JSON.stringify(data.task.actual_result_payload, null, 2)}
                </pre>
              </div>
            )}

            {data.task.last_error && isPrivileged && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 break-words">
                <strong>Последняя ошибка:</strong> {data.task.last_error}
              </div>
            )}

            {isPrivileged && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Действия оператора (D05 / D06)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => retryMut.mutate()}
                    disabled={retryMut.isPending || data.task.delivery_status === 'MANUALLY_CLOSED'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-45 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Повторить вручную (новый operation_id)
                  </button>
                </div>
                {data.task.delivery_status !== 'MANUALLY_CLOSED' && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-slate-100">
                    <input
                      type="text"
                      value={closeNote}
                      onChange={(e) => setCloseNote(e.target.value)}
                      placeholder="Причина закрытия (необязательно)..."
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => closeMut.mutate()}
                      disabled={closeMut.isPending}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-medium text-violet-700 hover:bg-violet-100 disabled:opacity-45 cursor-pointer shrink-0"
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      Считать выполненным
                    </button>
                  </div>
                )}
              </div>
            )}

            {isPrivileged && data.dispatch_operations && (
              <div className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Попытки отправки (D04: новый operation_id на каждый запрос)
                </h2>
                <div className="space-y-1.5">
                  {data.dispatch_operations.map((op) => (
                    <div
                      key={op.operation_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="font-mono text-slate-700 break-all min-w-0">
                        #{op.attempt_number} [{op.trigger_type}] · {op.operation_id}
                      </div>
                      <span className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700">
                        {op.status} {op.http_status ? `(${op.http_status})` : ''}
                      </span>
                    </div>
                  ))}
                  {data.dispatch_operations.length === 0 && (
                    <p className="text-xs text-slate-400">Попыток отправки ещё не было.</p>
                  )}
                </div>
              </div>
            )}

            {isPrivileged && data.incoming_results && data.incoming_results.length > 0 && (
              <div className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Входящие результаты (последний пришедший актуален по D04)
                </h2>
                <div className="space-y-1.5">
                  {data.incoming_results.map((res) => (
                    <div
                      key={res.id}
                      className={`rounded-lg border px-3 py-2 text-xs ${
                        res.applied_as_current
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                          : 'border-slate-200 bg-slate-50 text-slate-500'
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
              <div className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Журнал аудита (D06 / D07)
                </h2>
                <div className="space-y-1 max-h-44 overflow-y-auto">
                  {data.audit_logs.map((log) => (
                    <div key={log.id} className="rounded border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                      <span className="font-mono font-medium text-blue-700">{log.action}</span>{' '}
                      <span className="text-slate-500">({log.actor_role})</span> ·{' '}
                      <span className="text-slate-500 tabular-nums">{new Date(log.created_at).toLocaleString()}</span>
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
