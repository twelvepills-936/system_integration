import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  LogOut,
  Plus,
  CopyCheck,
  FileCheck2,
  Shield,
  Send,
  ListTodo,
  AlertTriangle,
  GitCompareArrows,
  Search,
} from 'lucide-react';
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

  const [title, setTitle] = useState('Перевод средств #101');
  const [payloadText, setPayloadText] = useState('{"amount": 1500, "currency": "RUB"}');
  const [forcePermanentErr, setForcePermanentErr] = useState(false);
  const [idemKey, setIdemKey] = useState<string>(() => newIdemKey());
  const [lastCreateNotice, setLastCreateNotice] = useState<string | null>(null);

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
    refetchInterval: 2500,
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
      }>('/api/v1/reports/completed?limit=50'),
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
      if (forcePermanentErr) {
        parsedPayload = { ...parsedPayload, force_error: 'PERMANENT' };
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
      <main className="min-h-screen flex items-center justify-center p-6 bg-[#F7F8FA]">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="surface-card w-full max-w-xl p-8 space-y-6"
        >
          <div>
            <div className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
              <Shield className="h-3.5 w-3.5 text-blue-600" />
              SyncPulse · Контроль интеграционного обмена
            </div>
            <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">
              Вход в рабочее пространство
            </h1>
            <p className="mt-1.5 text-sm text-slate-500">
              Выберите демонстрационную роль (пароль для всех:{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">demo123</code>).
              Разделение прав проверяется на сервере.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {demoUsersQuery.data?.users.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => loginMut.mutate({ username: u.username, password: 'demo123' })}
                className="surface-card surface-card-interactive p-4 text-left cursor-pointer min-w-0"
              >
                <div className="text-sm font-semibold text-slate-900 truncate">{u.display_name}</div>
                <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="font-mono truncate">{u.username}</span>
                  <span className="shrink-0 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-700">
                    {u.role}
                  </span>
                </div>
              </button>
            ))}
          </div>
          {loginMut.isError && (
            <p className="text-xs text-rose-600 break-words">{(loginMut.error as Error).message}</p>
          )}
        </motion.div>
      </main>
    );
  }

  const user = meQuery.data;
  const isPrivileged = user.role === 'OPERATOR' || user.role === 'MANAGER';

  const navItems: { id: Tab; label: string; icon: typeof ListTodo }[] = [
    { id: 'tasks', label: 'Задания', icon: ListTodo },
    ...(isPrivileged ? [{ id: 'queue' as Tab, label: 'Очередь оператора', icon: AlertTriangle }] : []),
    { id: 'report', label: 'Отчёт о выполнении', icon: FileCheck2 },
    ...(isPrivileged ? [{ id: 'reconciliation' as Tab, label: 'Сверка и эмулятор', icon: GitCompareArrows }] : []),
  ];

  const pageMeta: Record<Tab, { title: string; subtitle: string }> = {
    tasks: {
      title: 'Реестр заданий',
      subtitle:
        user.role === 'INITIATOR'
          ? 'Отображаются только ваши поручения. Статус «Выполнено» появляется после подтверждения приёма внешней системой (D02).'
          : 'Единый реестр поручений с контролем идемпотентности и фактического результата.',
    },
    queue: {
      title: 'Очередь оператора',
      subtitle: 'Проблемные и повторяемые задания с ручным повтором и закрытием без искажения факта исполнения (D05 / D06).',
    },
    report: {
      title: 'Отчёт о фактическом выполнении',
      subtitle: 'В отчёт попадают только задания с подтверждённым результатом от внешней системы (D02).',
    },
    reconciliation: {
      title: 'Сверка и внешний эмулятор',
      subtitle: 'Сопоставление внутреннего реестра с независимым счётчиком исполнений внешнего сервиса (D07 / D08).',
    },
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F7F8FA] text-slate-900">
      {/* Left Sidebar (Desktop) / Top Bar (Mobile) */}
      <aside className="lg:w-64 lg:shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col justify-between">
        <div className="p-4 lg:p-5 space-y-5">
          <div className="flex items-center justify-between lg:justify-start gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="shrink-0 h-8 w-8 rounded-lg bg-slate-900 text-white flex items-center justify-center text-xs font-bold tracking-tight">
                SP
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 leading-tight">SyncPulse</div>
                <div className="text-[11px] text-slate-500">Integration Ops</div>
              </div>
            </div>
            <button
              type="button"
              onClick={logout}
              className="lg:hidden inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Выйти
            </button>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto" aria-label="Навигация">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-slate-200 space-y-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 truncate">{user.display_name}</div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-500">{user.role}</div>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5 text-slate-500" />
            Сменить роль
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-6xl space-y-6">
        <header className="border-b border-slate-200 pb-4">
          <h1 className="text-lg font-semibold text-slate-900">{pageMeta[tab].title}</h1>
          <p className="mt-1 text-xs text-slate-500">{pageMeta[tab].subtitle}</p>
        </header>

        {tab === 'tasks' && (
          <motion.div
            key="tasks"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16 }}
            className="space-y-6"
          >
            <section className="surface-card surface-card-interactive p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Plus className="h-4 w-4 text-blue-600" />
                  Новое поручение
                </h2>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  Idempotency-Key: {idemKey.slice(0, 12)}...
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Название поручения</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Например: Перевод средств #101"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Параметры (JSON)</label>
                  <input
                    type="text"
                    value={payloadText}
                    onChange={(e) => setPayloadText(e.target.value)}
                    placeholder='{"amount": 1500}'
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={createTaskMut.isPending}
                    onClick={() => createTaskMut.mutate({ forceNewKey: true })}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Отправить новое поручение
                  </button>
                  <button
                    type="button"
                    disabled={createTaskMut.isPending}
                    onClick={() => createTaskMut.mutate({ forceNewKey: false })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                  >
                    <CopyCheck className="h-3.5 w-3.5" />
                    Повторный клик при зависании
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={forcePermanentErr}
                    onChange={(e) => setForcePermanentErr(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Отвергаемый формат (тест ошибки 422, D05)</span>
                </label>
              </div>

              {lastCreateNotice && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900 break-words">
                  {lastCreateNotice}
                </div>
              )}
            </section>

            <section className="surface-card surface-card-interactive p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900 tabular-nums">
                  Список заданий ({tasksQuery.data?.total ?? 0})
                </h2>
                <div className="relative w-full sm:w-64">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(0);
                    }}
                    placeholder="Поиск по названию или ID..."
                    className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div tabIndex={0} role="region" aria-label="Реестр заданий" className="table-wrapper rounded-lg border border-slate-200">
                <table className="si-table text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="px-4 py-3 font-medium">Поручение</th>
                      {isPrivileged && <th className="px-4 py-3 font-medium">Инициатор</th>}
                      <th className="px-4 py-3 font-medium">Статус</th>
                      {isPrivileged && <th className="px-4 py-3 font-medium">Тех. стадия</th>}
                      <th className="px-4 py-3 font-medium">Факт. результат</th>
                      <th className="px-4 py-3 font-medium">Создано</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {tasksQuery.data?.items.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-3 max-w-[260px]">
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(t.id)}
                            title={t.title}
                            className="font-medium text-slate-900 hover:text-blue-600 transition-colors text-left cursor-pointer truncate block max-w-full"
                          >
                            {t.title}
                          </button>
                        </td>
                        {isPrivileged && <td className="px-4 py-3 text-slate-600">{t.initiator_name}</td>}
                        <td className="px-4 py-3">
                          <InitiatorStatusBadge task={t} />
                        </td>
                        {isPrivileged && (
                          <td className="px-4 py-3">
                            <TechnicalStatusBadge status={t.delivery_status} />
                          </td>
                        )}
                        <td className="px-4 py-3">
                          {t.has_actual_result ? (
                            <span className="text-emerald-700 font-medium">Получен</span>
                          ) : (
                            <span className="text-slate-400">Ожидается</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-500 tabular-nums whitespace-nowrap">
                          {new Date(t.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                    {tasksQuery.data?.items.length === 0 && (
                      <tr>
                        <td colSpan={isPrivileged ? 6 : 4} className="p-8 text-center text-slate-400">
                          Заданий пока нет. Создайте первое поручение выше.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {tasksQuery.data && tasksQuery.data.total > 50 && (
                <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                  <span>
                    Страница {page + 1} из {Math.ceil(tasksQuery.data.total / 50)}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={page === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Назад
                    </button>
                    <button
                      type="button"
                      disabled={(page + 1) * 50 >= tasksQuery.data.total}
                      onClick={() => setPage((p) => p + 1)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Вперёд
                    </button>
                  </div>
                </div>
              )}
            </section>
          </motion.div>
        )}

        {tab === 'report' && (
          <motion.section
            key="report"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16 }}
            className="surface-card surface-card-interactive p-6 space-y-5"
          >
            {reportQuery.data && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs tabular-nums">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-slate-500">Всего заданий</div>
                  <div className="mt-1.5 text-2xl font-semibold text-slate-900">{reportQuery.data.summary.total_tasks}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-slate-500">«Выполнено» у инициатора</div>
                  <div className="mt-1.5 text-2xl font-semibold text-blue-700">
                    {reportQuery.data.summary.initiator_visible_completed}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="text-emerald-700">Фактически с результатом</div>
                  <div className="mt-1.5 text-2xl font-semibold text-emerald-800">
                    {reportQuery.data.summary.actual_result_completed}
                  </div>
                </div>
                <div className="rounded-xl border border-violet-200 bg-violet-50 p-4">
                  <div className="text-violet-700">Закрыто без результата</div>
                  <div className="mt-1.5 text-2xl font-semibold text-violet-800">
                    {reportQuery.data.summary.manually_closed_without_result}
                  </div>
                </div>
              </div>
            )}

            <div tabIndex={0} role="region" aria-label="Отчёт о выполнении" className="table-wrapper rounded-lg border border-slate-200">
              <table className="si-table text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="px-4 py-3 font-medium">Поручение</th>
                    <th className="px-4 py-3 font-medium">Инициатор</th>
                    <th className="px-4 py-3 font-medium">Статус результата</th>
                    <th className="px-4 py-3 font-medium">Получен в системе</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {reportQuery.data?.items.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-4 py-3 max-w-[260px]">
                        <button
                          type="button"
                          onClick={() => setSelectedTaskId(t.id)}
                          title={t.title}
                          className="font-medium text-slate-900 hover:text-blue-600 text-left cursor-pointer truncate block max-w-full"
                        >
                          {t.title}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{t.initiator_name}</td>
                      <td className="px-4 py-3 font-mono text-emerald-700">{t.actual_result_status}</td>
                      <td className="px-4 py-3 text-slate-500 tabular-nums whitespace-nowrap">
                        {t.last_result_received_at ? new Date(t.last_result_received_at).toLocaleString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.section>
        )}

        {(tab === 'queue' || tab === 'reconciliation') && isPrivileged && (
          <OperatorEmulatorPanel mode={tab} onSelectTask={setSelectedTaskId} />
        )}
      </main>

      <TaskDetailDialog
        taskId={selectedTaskId}
        userRole={user.role}
        onClose={() => setSelectedTaskId(null)}
      />
    </div>
  );
}
