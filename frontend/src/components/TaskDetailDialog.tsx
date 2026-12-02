import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { X, RefreshCw, CheckSquare, CheckCircle2, Clock } from 'lucide-react';
import { Button, Input } from 'glisse';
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
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div className="min-w-0">
            <h1 id="task-dialog-title" className="text-lg font-semibold text-white break-words">
              {data?.task.title || 'Детали задания'}
            </h1>
            {data?.task && (
              <p className="mt-1 font-mono text-xs text-slate-400 break-all">
                ID / business_key: {data.task.id}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно"
            className="rounded-lg border border-white/15 bg-white/5 p-2 text-slate-300 hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading && <p className="text-sm text-slate-400">Загрузка данных...</p>}
        {error && <p className="text-sm text-rose-400">{(error as Error).message}</p>}

        {data?.task && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
              <div>
                <div className="text-xs text-slate-400">Статус для инициатора (D02)</div>
                <div className="mt-1">
                  <InitiatorStatusBadge task={data.task} />
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Фактический результат внешней системы</div>
                <div className="mt-1 flex items-center gap-1.5 font-medium">
                  {data.task.has_actual_result ? (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Получен ({data.task.actual_result_status})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <Clock className="h-4 w-4" />
                      Результат ещё не поступал
                    </span>
                  )}
                </div>
              </div>
              {isPrivileged && (
                <>
                  <div>
                    <div className="text-xs text-slate-400">Внутренний статус доставки</div>
                    <div className="mt-1">
                      <TechnicalStatusBadge status={data.task.delivery_status} />
                      <span className="ml-2 text-xs text-slate-400">попыток ретрая: {data.task.retry_count}</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-400">Idempotency-Key (D01)</div>
                    <div className="mt-1 font-mono text-xs text-slate-300 break-all">
                      {data.task.idempotency_key}
                    </div>
                  </div>
                </>
              )}
            </div>

            {data.task.has_actual_result && data.task.actual_result_payload && (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  Актуальный результат (последний пришедший по D04)
                </div>
                <pre className="mt-2 overflow-x-auto text-xs text-emerald-100">
                  {JSON.stringify(data.task.actual_result_payload, null, 2)}
                </pre>
              </div>
            )}

            {data.task.last_error && isPrivileged && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 break-words">
                <strong>Последняя ошибка:</strong> {data.task.last_error}
              </div>
            )}

            {isPrivileged && (
              <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Действия оператора (D05 / D06)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="filled"
                    size="sm"
                    loading={retryMut.isPending}
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => retryMut.mutate()}
                    disabled={retryMut.isPending || data.task.delivery_status === 'MANUALLY_CLOSED'}
                  >
                    Повторить вручную (новый operation_id)
                  </Button>
                </div>
                {data.task.delivery_status !== 'MANUALLY_CLOSED' && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-white/10">
                    <div className="flex-1">
                      <Input
                        size="sm"
                        value={closeNote}
                        onValueChange={setCloseNote}
                        placeholder="Причина закрытия (необязательно)..."
                      />
                    </div>
                    <Button
                      variant="glass"
                      size="sm"
                      tint="#a855f7"
                      loading={closeMut.isPending}
                      icon={<CheckSquare className="h-3.5 w-3.5" />}
                      onClick={() => closeMut.mutate()}
                    >
                      Считать выполненным
                    </Button>
                  </div>
                )}
              </div>
            )}

            {isPrivileged && data.dispatch_operations && (
              <div className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Попытки отправки (D04: новый operation_id на каждый запрос)
                </h2>
                <div className="space-y-1.5">
                  {data.dispatch_operations.map((op) => (
                    <div
                      key={op.operation_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2 text-xs"
                    >
                      <div className="font-mono text-slate-200 break-all min-w-0">
                        #{op.attempt_number} [{op.trigger_type}] · {op.operation_id}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px]">
                          {op.status} {op.http_status ? `(${op.http_status})` : ''}
                        </span>
                      </div>
                    </div>
                  ))}
                  {data.dispatch_operations.length === 0 && (
                    <p className="text-xs text-slate-500">Попыток отправки ещё не было.</p>
                  )}
                </div>
              </div>
            )}

            {isPrivileged && data.incoming_results && data.incoming_results.length > 0 && (
              <div className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Входящие результаты (последний пришедший актуален по D04)
                </h2>
                <div className="space-y-1.5">
                  {data.incoming_results.map((res) => (
                    <div
                      key={res.id}
                      className={`rounded-lg border px-3 py-2 text-xs ${
                        res.applied_as_current
                          ? 'border-emerald-400/40 bg-emerald-500/10'
                          : 'border-white/10 bg-slate-900/50 opacity-75'
                      }`}
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-mono">
                          {res.external_message_id} · {res.result_status}
                          {res.is_duplicate && ' [DUPLICATE]'}
                          {res.applied_as_current && ' [CURRENT]'}
                        </span>
                        <span className="text-slate-400">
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
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Журнал аудита (D06 / D07)
                </h2>
                <div className="space-y-1 max-h-44 overflow-y-auto">
                  {data.audit_logs.map((log) => (
                    <div key={log.id} className="rounded border border-white/5 bg-slate-900/40 px-3 py-1.5 text-xs text-slate-300">
                      <span className="font-mono text-sky-300">{log.action}</span>{' '}
                      <span className="text-slate-500">({log.actor_role})</span> ·{' '}
                      <span className="text-slate-400">{new Date(log.created_at).toLocaleString()}</span>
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
