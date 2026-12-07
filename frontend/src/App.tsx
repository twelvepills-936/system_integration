import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, MotionConfig } from 'motion/react';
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
  ArrowUpRight,
} from 'lucide-react';
import { apiFetch, getStoredToken, setStoredToken } from './api/client';
import { Task, User } from './types';
import { InitiatorStatusBadge, TechnicalStatusBadge } from './components/StatusBadge';
import { TaskDetailDialog } from './components/TaskDetailDialog';
import { OperatorEmulatorPanel } from './components/OperatorEmulatorPanel';
import { AmbientField } from './components/AmbientField';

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
      <MotionConfig reducedMotion="user">
        <div className="relative min-h-dvh bg-[#0d0f17] text-[#f2efe9]">
          <AmbientField />
          <main className="relative z-10 min-h-dvh flex items-center justify-center p-6">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="w-full max-w-2xl space-y-8"
            >
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] text-[#e9c46a]">
                  <Shield className="h-3.5 w-3.5 text-[#748ffc]" />
                  SYNCPULSE // INTEGRATION OPS · D01–D08
                </div>
                <h1 className="font-display text-3xl sm:text-5xl font-extrabold uppercase leading-[0.98] tracking-tight text-[#f2e5c6]">
                  Контроль интеграции
                </h1>
                <p className="max-w-xl text-sm sm:text-base text-[#a8a49c] leading-relaxed">
                  Выберите демонстрационную роль для входа (пароль для всех:{' '}
                  <code className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[#f2e5c6]">demo123</code>).
                  Разделение прав проверяется на сервере.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {demoUsersQuery.data?.users.map((u, idx) => (
                  <motion.button
                    key={u.id}
                    type="button"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3, delay: 0.05 * idx }}
                    onClick={() => loginMut.mutate({ username: u.username, password: 'demo123' })}
                    className="group surface-card surface-card-interactive p-5 text-left cursor-pointer min-w-0 hover:border-[#748ffc]/60"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-display text-sm font-bold text-[#f2e5c6] truncate group-hover:text-white transition-colors">
                        {u.display_name}
                      </div>
                      <ArrowUpRight className="h-4 w-4 text-[#a8a49c] group-hover:text-[#748ffc] shrink-0 transition-colors" />
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 text-xs text-[#a8a49c]">
                      <span className="font-mono truncate">{u.username}</span>
                      <span className="shrink-0 rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#e9c46a]">
                        {u.role}
                      </span>
                    </div>
                  </motion.button>
                ))}
              </div>

              {loginMut.isError && (
                <p className="text-xs text-rose-300 break-words">{(loginMut.error as Error).message}</p>
              )}
            </motion.div>
          </main>
        </div>
      </MotionConfig>
    );
  }

  const user = meQuery.data;
  const isPrivileged = user.role === 'OPERATOR' || user.role === 'MANAGER';

  const navItems: { id: Tab; num: string; label: string; icon: typeof ListTodo }[] = [
    { id: 'tasks', num: '01', label: 'Задания', icon: ListTodo },
    ...(isPrivileged ? [{ id: 'queue' as Tab, num: '02', label: 'Очередь оператора', icon: AlertTriangle }] : []),
    { id: 'report', num: isPrivileged ? '03' : '02', label: 'Отчёт о выполнении', icon: FileCheck2 },
    ...(isPrivileged ? [{ id: 'reconciliation' as Tab, num: '04', label: 'Сверка и эмулятор', icon: GitCompareArrows }] : []),
  ];

  const pageMeta: Record<Tab, { kicker: string; title: string; subtitle: string }> = {
    tasks: {
      kicker: '01 // РЕЕСТР ЗАДАНИЙ',
      title: 'Реестр заданий',
      subtitle:
        user.role === 'INITIATOR'
          ? 'Отображаются только ваши поручения. Статус «Выполнено» появляется после подтверждения приёма внешней системой (D02).'
          : 'Единый реестр поручений с контролем идемпотентности и фактического результата.',
    },
    queue: {
      kicker: '02 // ОЧЕРЕДЬ ОПЕРАТОРА',
      title: 'Очередь оператора',
      subtitle: 'Проблемные и повторяемые задания с ручным повтором и закрытием без искажения факта исполнения (D05 / D06).',
    },
    report: {
      kicker: '03 // ПОДТВЕРЖДЁННЫЙ ФАКТ',
      title: 'Отчёт о фактическом выполнении',
      subtitle: 'В отчёт попадают только задания с подтверждённым результатом от внешней системы (D02).',
    },
    reconciliation: {
      kicker: '04 // СВЕРКА И ЭМУЛЯТОР',
      title: 'Сверка и внешний эмулятор',
      subtitle: 'Сопоставление внутреннего реестра с независимым счётчиком исполнений внешнего сервиса (D07 / D08).',
    },
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-dvh flex flex-col lg:flex-row bg-[#0d0f17] text-[#f2efe9]">
        <AmbientField />

        {/* Left Sidebar (Desktop) / Top Bar (Mobile) */}
        <aside className="relative z-20 lg:w-72 lg:shrink-0 border-b lg:border-b-0 lg:border-r border-white/12 bg-[#0b0d14]/85 backdrop-blur-xl flex flex-col justify-between">
          <div className="p-4 lg:p-6 space-y-5">
            <div className="flex items-center justify-between lg:justify-start gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="shrink-0 h-9 w-9 rounded-full border border-[#e9c46a]/45 bg-[#151824] text-[#f2e5c6] flex items-center justify-center font-display text-xs font-bold tracking-tight">
                  SP
                </div>
                <div className="min-w-0">
                  <div className="font-display text-sm font-bold text-[#f2e5c6] leading-tight uppercase tracking-tight">
                    SyncPulse
                  </div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#a8a49c]">
                    Integration Ops
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="lg:hidden inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#f2efe9] hover:border-[#e9c46a] cursor-pointer transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                Выйти
              </button>
            </div>

            <nav className="flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0" aria-label="Навигация">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`relative flex items-center gap-2.5 rounded-full lg:rounded-xl px-3.5 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'text-[#0d0f17] font-semibold'
                        : 'text-[#a8a49c] hover:text-[#f2efe9] hover:bg-white/[0.04]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="sp-active-tab"
                        transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                        className="absolute inset-0 rounded-full lg:rounded-xl bg-[#f2e5c6]"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#0d0f17]' : 'text-[#748ffc]'}`} />
                      <span className="font-mono text-[10px] opacity-65 hidden lg:inline">{item.num}</span>
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="hidden lg:block p-5 border-t border-white/12 space-y-3">
            <div className="min-w-0">
              <div className="font-display text-xs font-bold text-[#f2e5c6] truncate">{user.display_name}</div>
              <div className="mt-1 inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#e9c46a]">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                {user.role}
              </div>
            </div>
            <button
              type="button"
              onClick={logout}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-white/20 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-[#f2efe9] hover:border-[#e9c46a] hover:text-[#e9c46a] cursor-pointer transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              Сменить роль
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <main className="relative z-10 flex-1 min-w-0 p-4 sm:p-6 lg:p-10 max-w-6xl space-y-7">
          <header className="border-b border-white/12 pb-5">
            <span className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#748ffc]">
              {pageMeta[tab].kicker}
            </span>
            <h1 className="font-display mt-1.5 text-xl sm:text-3xl font-bold tracking-tight text-[#f2e5c6]">
              {pageMeta[tab].title}
            </h1>
            <p className="mt-1.5 text-xs sm:text-sm text-[#a8a49c] leading-relaxed">{pageMeta[tab].subtitle}</p>
          </header>

          {tab === 'tasks' && (
            <motion.div
              key="tasks"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              <section className="surface-card surface-card-interactive p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#f2e5c6] flex items-center gap-2">
                    <Plus className="h-4 w-4 text-[#748ffc]" />
                    Новое поручение
                  </h2>
                  <span className="font-mono text-[11px] text-[#a8a49c] tabular-nums">
                    Idempotency-Key: <span className="text-[#e9c46a]">{idemKey.slice(0, 12)}...</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="min-w-0">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[#a8a49c] mb-1.5">
                      Название поручения
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Например: Перевод средств #101"
                      className="w-full rounded-xl border border-white/15 bg-[#090b11] px-4 py-2.5 text-sm text-[#f2efe9] placeholder:text-[#a8a49c]/50 focus:border-[#748ffc] focus:outline-none"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[#a8a49c] mb-1.5">
                      Параметры (JSON)
                    </label>
                    <input
                      type="text"
                      value={payloadText}
                      onChange={(e) => setPayloadText(e.target.value)}
                      placeholder='{"amount": 1500}'
                      className="w-full rounded-xl border border-white/15 bg-[#090b11] px-4 py-2.5 font-mono text-xs text-[#f2efe9] placeholder:text-[#a8a49c]/50 focus:border-[#748ffc] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={createTaskMut.isPending}
                      onClick={() => createTaskMut.mutate({ forceNewKey: true })}
                      className="inline-flex items-center gap-2 rounded-full bg-[#4c6ef5] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#5c7cfa] disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Отправить новое поручение
                    </button>
                    <button
                      type="button"
                      disabled={createTaskMut.isPending}
                      onClick={() => createTaskMut.mutate({ forceNewKey: false })}
                      className="inline-flex items-center gap-2 rounded-full border border-[#e9c46a]/40 bg-[#e9c46a]/10 px-4 py-2.5 text-xs font-semibold text-[#f2e5c6] hover:bg-[#e9c46a]/20 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <CopyCheck className="h-3.5 w-3.5 text-[#e9c46a]" />
                      Повторный клик при зависании
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-2.5 text-xs text-[#a8a49c] hover:text-[#f2efe9] cursor-pointer select-none transition-colors">
                    <input
                      type="checkbox"
                      checked={forcePermanentErr}
                      onChange={(e) => setForcePermanentErr(e.target.checked)}
                      className="h-4 w-4 rounded border-white/25 bg-[#090b11] accent-[#f28482]"
                    />
                    <span>Отвергаемый формат (тест ошибки 422, D05)</span>
                  </label>
                </div>

                {lastCreateNotice && (
                  <div className="rounded-xl border border-[#748ffc]/35 bg-[#748ffc]/10 px-4 py-3 text-xs text-[#dce4ff] break-words">
                    {lastCreateNotice}
                  </div>
                )}
              </section>

              <section className="surface-card surface-card-interactive p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#f2e5c6] tabular-nums">
                    Список заданий ({tasksQuery.data?.total ?? 0})
                  </h2>
                  <div className="relative w-full sm:w-72">
                    <Search className="h-3.5 w-3.5 text-[#a8a49c] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(0);
                      }}
                      placeholder="Поиск по названию или ID..."
                      className="w-full rounded-full border border-white/15 bg-[#090b11] pl-9 pr-4 py-2 text-xs text-[#f2efe9] placeholder:text-[#a8a49c]/55 focus:border-[#748ffc] focus:outline-none"
                    />
                  </div>
                </div>

                <div tabIndex={0} role="region" aria-label="Реестр заданий" className="table-wrapper rounded-xl border border-white/12">
                  <table className="si-table text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/12 font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">
                        <th className="px-4 py-3 font-medium">Поручение</th>
                        {isPrivileged && <th className="px-4 py-3 font-medium">Инициатор</th>}
                        <th className="px-4 py-3 font-medium">Статус</th>
                        {isPrivileged && <th className="px-4 py-3 font-medium">Тех. стадия</th>}
                        <th className="px-4 py-3 font-medium">Факт. результат</th>
                        <th className="px-4 py-3 font-medium">Создано</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8 bg-[#111420]/60">
                      {tasksQuery.data?.items.map((t) => (
                        <tr key={t.id} className="hover:bg-white/[0.04] transition-colors">
                          <td className="px-4 py-3.5 max-w-[260px]">
                            <button
                              type="button"
                              onClick={() => setSelectedTaskId(t.id)}
                              title={t.title}
                              className="font-medium text-[#f2efe9] hover:text-[#748ffc] transition-colors text-left cursor-pointer truncate block max-w-full"
                            >
                              {t.title}
                            </button>
                          </td>
                          {isPrivileged && <td className="px-4 py-3.5 text-[#a8a49c]">{t.initiator_name}</td>}
                          <td className="px-4 py-3.5">
                            <InitiatorStatusBadge task={t} />
                          </td>
                          {isPrivileged && (
                            <td className="px-4 py-3.5">
                              <TechnicalStatusBadge status={t.delivery_status} />
                            </td>
                          )}
                          <td className="px-4 py-3.5">
                            {t.has_actual_result ? (
                              <span className="text-emerald-300 font-medium">Получен</span>
                            ) : (
                              <span className="text-[#a8a49c]/70">Ожидается</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-[#a8a49c] tabular-nums whitespace-nowrap">
                            {new Date(t.created_at).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                      {tasksQuery.data?.items.length === 0 && (
                        <tr>
                          <td colSpan={isPrivileged ? 6 : 4} className="p-8 text-center text-[#a8a49c]">
                            Заданий пока нет. Создайте первое поручение выше.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {tasksQuery.data && tasksQuery.data.total > 50 && (
                  <div className="flex items-center justify-between text-xs text-[#a8a49c] tabular-nums">
                    <span>
                      Страница {page + 1} из {Math.ceil(tasksQuery.data.total / 50)}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={page === 0}
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                        className="rounded-full border border-white/15 bg-white/[0.04] px-4 py-1.5 font-medium text-[#f2efe9] hover:border-[#748ffc] disabled:opacity-35 cursor-pointer transition-colors"
                      >
                        Назад
                      </button>
                      <button
                        type="button"
                        disabled={(page + 1) * 50 >= tasksQuery.data.total}
                        onClick={() => setPage((p) => p + 1)}
                        className="rounded-full border border-white/15 bg-white/[0.04] px-4 py-1.5 font-medium text-[#f2efe9] hover:border-[#748ffc] disabled:opacity-35 cursor-pointer transition-colors"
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
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="surface-card surface-card-interactive p-6 space-y-5"
            >
              {reportQuery.data && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs tabular-nums">
                  <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-4">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#a8a49c]">Всего заданий</div>
                    <div className="font-display mt-2 text-2xl font-bold text-[#f2e5c6]">
                      {reportQuery.data.summary.total_tasks}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#748ffc]/30 bg-[#748ffc]/10 p-4">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#b5c4ff]">
                      «Выполнено» у инициатора
                    </div>
                    <div className="font-display mt-2 text-2xl font-bold text-[#dce4ff]">
                      {reportQuery.data.summary.initiator_visible_completed}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                      Фактически с результатом
                    </div>
                    <div className="font-display mt-2 text-2xl font-bold text-emerald-200">
                      {reportQuery.data.summary.actual_result_completed}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-violet-400/30 bg-violet-400/10 p-4">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-violet-300">
                      Закрыто без результата
                    </div>
                    <div className="font-display mt-2 text-2xl font-bold text-violet-200">
                      {reportQuery.data.summary.manually_closed_without_result}
                    </div>
                  </div>
                </div>
              )}

              <div tabIndex={0} role="region" aria-label="Отчёт о выполнении" className="table-wrapper rounded-xl border border-white/12">
                <table className="si-table text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/12 font-mono text-[11px] uppercase tracking-wider text-[#a8a49c]">
                      <th className="px-4 py-3 font-medium">Поручение</th>
                      <th className="px-4 py-3 font-medium">Инициатор</th>
                      <th className="px-4 py-3 font-medium">Статус результата</th>
                      <th className="px-4 py-3 font-medium">Получен в системе</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8 bg-[#111420]/60">
                    {reportQuery.data?.items.map((t) => (
                      <tr key={t.id} className="hover:bg-white/[0.04] transition-colors">
                        <td className="px-4 py-3.5 max-w-[260px]">
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(t.id)}
                            title={t.title}
                            className="font-medium text-[#f2efe9] hover:text-[#748ffc] text-left cursor-pointer truncate block max-w-full transition-colors"
                          >
                            {t.title}
                          </button>
                        </td>
                        <td className="px-4 py-3.5 text-[#a8a49c]">{t.initiator_name}</td>
                        <td className="px-4 py-3.5 font-mono text-emerald-300">{t.actual_result_status}</td>
                        <td className="px-4 py-3.5 text-[#a8a49c] tabular-nums whitespace-nowrap">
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
    </MotionConfig>
  );
}
