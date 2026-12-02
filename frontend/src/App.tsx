import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Glass, Button } from 'glisse';
import { LogOut, Plus, CopyCheck, FileCheck2, Layers, Shield, Send } from 'lucide-react';
import { apiFetch, getStoredToken, setStoredToken } from './api/client';
import { Task, User } from './types';
import { InitiatorStatusBadge, TechnicalStatusBadge } from './components/StatusBadge';
import { TaskDetailDialog } from './components/TaskDetailDialog';
import { OperatorEmulatorPanel } from './components/OperatorEmulatorPanel';

type Tab = 'tasks' | 'queue' | 'report' | 'reconciliation';

function newIdemKey() {
  return crypto.randomUUID ? crypto.randomUUID() : `idem-${Date.now()}-${Math.random()}`;
}

export default function App() {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(getStoredToken());
  const [tab, setTab] = useState<Tab>('tasks');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  // Task creation form state (D01)
  const [title, setTitle] = useState('Перевод средств #101');
  const [payloadText, setPayloadText] = useState('{"amount": 1500, "currency": "RUB"}');
  const [idemKey, setIdemKey] = useState<string>(() => newIdemKey());
  const [lastCreateNotice, setLastCreateNotice] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);

  const meQuery = useQuery({
    queryKey: ['me', token],
    queryFn: () => apiFetch<User & { user_id: string }>('/api/v1/auth/me'),
    enabled: Boolean(token),
    retry: false,
  });

  useEffect(() => {
    if (meQuery.isError) {
      setStoredToken(null);
      setToken(null);
    }
  }, [meQuery.isError]);

  const demoUsersQuery = useQuery({
    queryKey: ['demo-users'],
    queryFn: () => apiFetch<{ users: User[]; default_password: string }>('/api/v1/auth/demo-users'),
    enabled: !token,
  });

  const loginMut = useMutation({
    mutationFn: (creds: { username: string; password: string }) =>
      apiFetch<{ token: string; user: User }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify(creds),
      }),
    onSuccess: (data) => {
      setStoredToken(data.token);
      setToken(data.token);
      setTab('tasks');
      queryClient.clear();
    },
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks', page, search, token],
    queryFn: () =>
      apiFetch<{ items: Task[]; total: number; limit: number; offset: number }>(
        `/api/v1/tasks?limit=50&offset=${page * 50}&search=${encodeURIComponent(search)}`
      ),
    enabled: Boolean(token) && tab === 'tasks',
    refetchInterval: 2000,
  });

  const reportQuery = useQuery({
    queryKey: ['completed-report', token],
    queryFn: () =>
      apiFetch<{
        summary: {
          total_tasks: number;
          initiator_visible_completed: number;
          actual_result_completed: number;
          manually_closed_without_result: number;
        };
        items: Task[];
      }>('/api/v1/reports/completed'),
    enabled: Boolean(token) && tab === 'report',
    refetchInterval: 3000,
  });

  const createTaskMut = useMutation({
    mutationFn: async (opts: { forceNewKey: boolean }) => {
      const keyToSend = opts.forceNewKey ? newIdemKey() : idemKey;
      let parsedPayload: Record<string, unknown> = {};
      try {
        parsedPayload = JSON.parse(payloadText || '{}');
      } catch {
        throw new Error('Некорректный JSON в параметрах задания');
      }
      const res = await apiFetch<{ task: Task; idempotent_replay: boolean }>('/api/v1/tasks', {
        method: 'POST',
        headers: { 'Idempotency-Key': keyToSend },
        body: JSON.stringify({ title, payload: parsedPayload }),
      });
      return { ...res, usedKey: keyToSend, forceNewKey: opts.forceNewKey };
    },
    onSuccess: (res) => {
      if (res.idempotent_replay) {
        setLastCreateNotice(`Повторный клик (D01): возвращено существующее задание ${res.task.id} без создания дубля.`);
      } else {
        setLastCreateNotice(`Создано новое задание ${res.task.id}.`);
      }
      if (res.forceNewKey) {
        setIdemKey(newIdemKey());
      }
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err: Error) => {
      setLastCreateNotice(`Ошибка: ${err.message}`);
    },
  });

  const logout = () => {
    setStoredToken(null);
    setToken(null);
    queryClient.clear();
  };

  if (!token || !meQuery.data) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <Glass className="w-full max-w-xl rounded-3xl border border-white/15 bg-white/5 p-8 space-y-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-300">
              <Shield className="h-3.5 w-3.5" />
              SyncPulse · Прототип управления интеграцией
            </div>
            <h1 className="mt-3 text-2xl font-bold text-white">Вход в систему</h1>
            <p className="mt-1 text-sm text-slate-400">
              Выберите демонстрационную роль (пароль для всех: <code className="text-slate-200">demo123</code>).
              Права доступа проверяются на сервере (D07).
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {demoUsersQuery.data?.users.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => loginMut.mutate({ username: u.username, password: 'demo123' })}
                className="rounded-2xl border border-white/15 bg-slate-900/60 p-4 text-left hover:border-sky-400/50 hover:bg-slate-900/90 transition"
              >
                <div className="text-sm font-semibold text-white">{u.display_name}</div>
                <div className="mt-1 flex items-center justify-between text-xs text-slate-400">
                  <span className="font-mono">{u.username}</span>
                  <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                    {u.role}
                  </span>
                </div>
              </button>
            ))}
          </div>
          {loginMut.isError && (
            <p className="text-xs text-rose-400">{(loginMut.error as Error).message}</p>
          )}
        </Glass>
      </main>
    );
  }

  const user = meQuery.data;
  const isPrivileged = user.role === 'OPERATOR' || user.role === 'MANAGER';

  return (
    <div className="min-h-screen p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <Glass className="rounded-2xl border border-white/15 bg-white/5 px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-sky-400 to-emerald-400 flex items-center justify-center text-slate-950 font-bold">
            SP
          </div>
          <div>
            <div className="text-sm font-semibold text-white">SyncPulse</div>
            <div className="text-xs text-slate-400">
              {user.display_name} · <span className="font-mono text-sky-300">{user.role}</span>
            </div>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-2" aria-label="Основная навигация">
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
              tab === 'tasks' ? 'bg-sky-500/25 text-white border border-sky-400/40' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            Мои задания
          </button>
          {isPrivileged && (
            <button
              type="button"
              onClick={() => setTab('queue')}
              className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                tab === 'queue' ? 'bg-sky-500/25 text-white border border-sky-400/40' : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              Очередь оператора
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('report')}
            className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
              tab === 'report' ? 'bg-sky-500/25 text-white border border-sky-400/40' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            Отчёт о выполнении
          </button>
          {isPrivileged && (
            <button
              type="button"
              onClick={() => setTab('reconciliation')}
              className={`rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                tab === 'reconciliation'
                  ? 'bg-sky-500/25 text-white border border-sky-400/40'
                  : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              Сверка и эмулятор
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            className="ml-2 inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-300 hover:bg-white/10"
          >
            <LogOut className="h-3.5 w-3.5" />
            Сменить роль
          </button>
        </nav>
      </Glass>

      {tab === 'tasks' && (
        <div className="space-y-6">
          <Glass className="rounded-2xl border border-white/15 bg-white/5 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Plus className="h-4 w-4 text-sky-400" />
                Новое задание
              </h2>
              <span className="font-mono text-[11px] text-slate-400">
                Текущий Idempotency-Key: {idemKey.slice(0, 12)}...
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Название поручения</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-slate-900/70 px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Данные (JSON)</label>
                <input
                  type="text"
                  value={payloadText}
                  onChange={(e) => setPayloadText(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-slate-900/70 px-3.5 py-2 font-mono text-xs text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => createTaskMut.mutate({ forceNewKey: true })} disabled={createTaskMut.isPending}>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                  <Send className="h-3.5 w-3.5" />
                  Отправить новое поручение
                </span>
              </Button>
              <button
                type="button"
                onClick={() => createTaskMut.mutate({ forceNewKey: false })}
                disabled={createTaskMut.isPending}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200 hover:bg-amber-500/20"
              >
                <CopyCheck className="h-3.5 w-3.5" />
                Повторный клик при зависании (тот же Idempotency-Key)
              </button>
            </div>

            {lastCreateNotice && (
              <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-200">
                {lastCreateNotice}
              </div>
            )}
          </Glass>

          <Glass className="rounded-2xl border border-white/15 bg-white/5 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Реестр заданий ({tasksQuery.data?.total ?? 0})
                </h2>
                <p className="text-xs text-slate-400">
                  {user.role === 'INITIATOR'
                    ? 'Вы видите только свои задания. Статус «Выполнено» появляется сразу после подтверждения приёма внешней системой (D02).'
                    : 'Оператор/руководитель видит задания всех инициаторов и их технические статусы.'}
                </p>
              </div>
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Поиск по названию или ID..."
                className="w-64 rounded-xl border border-white/15 bg-slate-900/70 px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
            </div>

            <div tabIndex={0} role="region" aria-label="Реестр заданий" className="table-wrapper rounded-xl border border-white/10">
              <table className="si-table text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="p-3">Поручение</th>
                    {isPrivileged && <th className="p-3">Инициатор</th>}
                    <th className="p-3">Статус для инициатора</th>
                    {isPrivileged && <th className="p-3">Тех. статус</th>}
                    <th className="p-3">Факт. результат</th>
                    <th className="p-3">Создано</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {tasksQuery.data?.items.map((t) => (
                    <tr key={t.id} className="hover:bg-white/5">
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => setSelectedTaskId(t.id)}
                          className="font-medium text-sky-300 hover:underline text-left"
                        >
                          {t.title}
                        </button>
                      </td>
                      {isPrivileged && <td className="p-3 text-slate-300">{t.initiator_name}</td>}
                      <td className="p-3">
                        <InitiatorStatusBadge task={t} />
                      </td>
                      {isPrivileged && (
                        <td className="p-3">
                          <TechnicalStatusBadge status={t.delivery_status} />
                        </td>
                      )}
                      <td className="p-3">
                        {t.has_actual_result ? (
                          <span className="text-emerald-300 font-medium">Получен</span>
                        ) : (
                          <span className="text-slate-500">Ожидается</span>
                        )}
                      </td>
                      <td className="p-3 text-slate-400">
                        {new Date(t.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {tasksQuery.data?.items.length === 0 && (
                    <tr>
                      <td colSpan={isPrivileged ? 6 : 4} className="p-6 text-center text-slate-400">
                        Заданий пока нет. Создайте первое поручение выше.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {tasksQuery.data && tasksQuery.data.total > 50 && (
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Страница {page + 1} из {Math.ceil(tasksQuery.data.total / 50)}
                </span>
                <div className="space-x-2">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-white/15 px-3 py-1 disabled:opacity-40"
                  >
                    Назад
                  </button>
                  <button
                    type="button"
                    disabled={(page + 1) * 50 >= tasksQuery.data.total}
                    onClick={() => setPage((p) => p + 1)}
                    className="rounded-lg border border-white/15 px-3 py-1 disabled:opacity-40"
                  >
                    Вперёд
                  </button>
                </div>
              </div>
            )}
          </Glass>
        </div>
      )}

      {tab === 'report' && (
        <Glass className="rounded-2xl border border-white/15 bg-white/5 p-5 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-emerald-400" />
              Отчёт о фактическом выполнении (D02 / D06)
            </h2>
            <p className="text-xs text-slate-400">
              В отчёт попадают <strong>только</strong> задания с подтверждённым фактическим результатом от внешней системы.
              Задания, закрытые оператором вручную без результата, сюда не включаются.
            </p>
          </div>

          {reportQuery.data && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-white/10 bg-slate-900/60 p-3.5">
                <div className="text-slate-400">Всего заданий</div>
                <div className="mt-1 text-xl font-bold text-white">{reportQuery.data.summary.total_tasks}</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-slate-900/60 p-3.5">
                <div className="text-slate-400">«Выполнено» у инициатора</div>
                <div className="mt-1 text-xl font-bold text-sky-300">
                  {reportQuery.data.summary.initiator_visible_completed}
                </div>
              </div>
              <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3.5">
                <div className="text-emerald-200">Фактически с результатом</div>
                <div className="mt-1 text-xl font-bold text-emerald-300">
                  {reportQuery.data.summary.actual_result_completed}
                </div>
              </div>
              <div className="rounded-xl border border-purple-400/30 bg-purple-500/10 p-3.5">
                <div className="text-purple-200">Закрыто вручную без результата</div>
                <div className="mt-1 text-xl font-bold text-purple-300">
                  {reportQuery.data.summary.manually_closed_without_result}
                </div>
              </div>
            </div>
          )}

          <div tabIndex={0} role="region" aria-label="Отчёт о выполнении" className="table-wrapper rounded-xl border border-white/10">
            <table className="si-table text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="p-3">Поручение</th>
                  <th className="p-3">Инициатор</th>
                  <th className="p-3">Статус результата</th>
                  <th className="p-3">Получен в системе</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {reportQuery.data?.items.map((t) => (
                  <tr key={t.id} className="hover:bg-white/5">
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => setSelectedTaskId(t.id)}
                        className="font-medium text-sky-300 hover:underline text-left"
                      >
                        {t.title}
                      </button>
                    </td>
                    <td className="p-3 text-slate-300">{t.initiator_name}</td>
                    <td className="p-3 font-mono text-emerald-300">{t.actual_result_status}</td>
                    <td className="p-3 text-slate-400">
                      {t.last_result_received_at ? new Date(t.last_result_received_at).toLocaleString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Glass>
      )}

      {(tab === 'queue' || tab === 'reconciliation') && isPrivileged && (
        <OperatorEmulatorPanel mode={tab} onSelectTask={setSelectedTaskId} />
      )}

      <TaskDetailDialog
        taskId={selectedTaskId}
        userRole={user.role}
        onClose={() => setSelectedTaskId(null)}
      />

      <footer className="flex items-center justify-between text-[11px] text-slate-500 pt-2">
        <span className="inline-flex items-center gap-1">
          <Layers className="h-3.5 w-3.5" />
          Go + PostgreSQL + React + Glisse 1.0 + Tailwind CSS
        </span>
        <span>Демо-прототип интеграционного контура</span>
      </footer>
    </div>
  );
}
