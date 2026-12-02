import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GlassPanel } from './components/GlassPanel';
import { AnimatedGlassBackground } from './components/AnimatedGlassBackground';
import BlurText from './components/reactbits/BlurText';
import { Button, SegmentedControl, Input, SearchField, Checkbox } from 'glisse';
import { AnimatePresence, motion } from 'motion/react';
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
      <>
        <AnimatedGlassBackground />
        <main className="min-h-screen flex items-center justify-center p-6">
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-xl"
          >
            <GlassPanel className="w-full rounded-3xl p-8 space-y-6">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.05] px-3 py-1 text-[11px] font-medium text-slate-300">
                  <Shield className="h-3.5 w-3.5 text-sky-400" />
                  SyncPulse · Контроль интеграционного обмена
                </div>
                <h1 className="mt-4 text-2xl font-semibold tracking-tight text-white">
                  <BlurText text="Вход в рабочее пространство" />
                </h1>
                <p className="mt-1.5 text-sm text-slate-400">
                  Выберите демонстрационную роль (пароль для всех: <code className="text-slate-200">demo123</code>).
                  Разделение доступа проверяется на сервере.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {demoUsersQuery.data?.users.map((u, idx) => (
                  <motion.button
                    key={u.id}
                    type="button"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05, duration: 0.25 }}
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => loginMut.mutate({ username: u.username, password: 'demo123' })}
                    className="glass-panel rounded-2xl p-4 text-left cursor-pointer min-w-0"
                  >
                    <div className="text-sm font-medium text-white truncate">{u.display_name}</div>
                    <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span className="font-mono truncate">{u.username}</span>
                      <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-slate-200">
                        {u.role}
                      </span>
                    </div>
                  </motion.button>
                ))}
              </div>
              {loginMut.isError && (
                <p className="text-xs text-rose-400 break-words">{(loginMut.error as Error).message}</p>
              )}
            </GlassPanel>
          </motion.div>
        </main>
      </>
    );
  }

  const user = meQuery.data;
  const isPrivileged = user.role === 'OPERATOR' || user.role === 'MANAGER';

  const navItems = [
    { value: 'tasks', label: <span className="whitespace-nowrap px-1">Задания</span> },
    ...(isPrivileged ? [{ value: 'queue', label: <span className="whitespace-nowrap px-1">Очередь</span> }] : []),
    { value: 'report', label: <span className="whitespace-nowrap px-1">Отчёт</span> },
    ...(isPrivileged ? [{ value: 'reconciliation', label: <span className="whitespace-nowrap px-1">Сверка</span> }] : []),
  ];

  return (
    <>
      <AnimatedGlassBackground />
      <div className="min-h-screen p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
        <GlassPanel className="rounded-2xl px-6 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="shrink-0 h-10 w-10 rounded-xl border border-white/20 bg-white/[0.08] flex items-center justify-center text-sm text-white font-semibold tracking-tight">
                SP
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold tracking-tight text-white">SyncPulse</div>
                <div className="text-xs text-slate-400 truncate">
                  {user.display_name} · <span className="font-mono text-slate-200">{user.role}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <SegmentedControl
                size="lg"
                items={navItems}
                value={tab}
                onValueChange={(v) => setTab(v as Tab)}
              />
              <Button variant="glass" size="lg" icon={<LogOut className="h-3.5 w-3.5" />} onClick={logout}>
                Сменить роль
              </Button>
            </div>
          </div>
        </GlassPanel>

      <AnimatePresence mode="wait">
        {tab === 'tasks' && (
          <motion.div
            key="tasks"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-5"
          >
            <GlassPanel className="rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Plus className="h-4 w-4 text-sky-400" />
                  Новое поручение
                </h2>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  Idempotency-Key: {idemKey.slice(0, 12)}...
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-300 mb-2">Название поручения</label>
                  <Input
                    size="lg"
                    style={{ width: '100%' }}
                    value={title}
                    onValueChange={setTitle}
                    placeholder="Например: Перевод средств #101"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-300 mb-2">Параметры (JSON)</label>
                  <Input
                    size="lg"
                    style={{ width: '100%' }}
                    value={payloadText}
                    onValueChange={setPayloadText}
                    placeholder='{"amount": 1500}'
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="filled"
                    size="md"
                    loading={createTaskMut.isPending}
                    icon={<Send className="h-3.5 w-3.5" />}
                    onClick={() => createTaskMut.mutate({ forceNewKey: true })}
                  >
                    Отправить новое поручение
                  </Button>
                  <Button
                    variant="glass"
                    size="md"
                    tint="#f59e0b"
                    disabled={createTaskMut.isPending}
                    icon={<CopyCheck className="h-3.5 w-3.5" />}
                    onClick={() => createTaskMut.mutate({ forceNewKey: false })}
                  >
                    Повторный клик при зависании
                  </Button>
                </div>

                <label className="inline-flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
                  <Checkbox checked={forcePermanentErr} onCheckedChange={setForcePermanentErr} />
                  <span>Отвергаемый формат (тест ошибки 422, D05)</span>
                </label>
              </div>

              <AnimatePresence>
                {lastCreateNotice && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs text-slate-200 break-words"
                  >
                    {lastCreateNotice}
                  </motion.div>
                )}
              </AnimatePresence>
            </GlassPanel>

            <GlassPanel className="rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white tabular-nums">
                    Реестр заданий ({tasksQuery.data?.total ?? 0})
                  </h2>
                  <p className="text-xs text-slate-400">
                    {user.role === 'INITIATOR'
                      ? 'Отображаются только ваши поручения. Зелёная отметка «Выполнено» появляется после подтверждения приёма (D02).'
                      : 'Видны задания всех инициаторов и их технические статусы доставки.'}
                  </p>
                </div>
                <div className="w-64">
                  <SearchField
                    size="sm"
                    value={search}
                    onValueChange={(v) => {
                      setSearch(v);
                      setPage(0);
                    }}
                    placeholder="Поиск по названию или ID..."
                  />
                </div>
              </div>

              <div tabIndex={0} role="region" aria-label="Реестр заданий" className="table-wrapper rounded-xl border border-white/10">
                <table className="si-table text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="p-3 font-medium">Поручение</th>
                      {isPrivileged && <th className="p-3 font-medium">Инициатор</th>}
                      <th className="p-3 font-medium">Статус</th>
                      {isPrivileged && <th className="p-3 font-medium">Тех. стадия</th>}
                      <th className="p-3 font-medium">Факт. результат</th>
                      <th className="p-3 font-medium">Создано</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.07]">
                    {tasksQuery.data?.items.map((t) => (
                      <tr key={t.id} className="hover:bg-white/[0.04] transition-colors">
                        <td className="p-3 max-w-[260px]">
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(t.id)}
                            title={t.title}
                            className="font-medium text-slate-100 hover:text-sky-300 transition-colors text-left cursor-pointer truncate block max-w-full"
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
                        <td className="p-3 text-slate-400 tabular-nums">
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
                <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                  <span>
                    Страница {page + 1} из {Math.ceil(tasksQuery.data.total / 50)}
                  </span>
                  <div className="flex gap-2">
                    <Button variant="glass" size="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                      Назад
                    </Button>
                    <Button
                      variant="glass"
                      size="sm"
                      disabled={(page + 1) * 50 >= tasksQuery.data.total}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Вперёд
                    </Button>
                  </div>
                </div>
              )}
            </GlassPanel>
          </motion.div>
        )}

        {tab === 'report' && (
          <motion.div
            key="report"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <GlassPanel className="rounded-2xl p-5 space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <FileCheck2 className="h-4 w-4 text-emerald-400" />
                  Отчёт о фактическом выполнении (D02 / D06)
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Включаются <strong>только</strong> задания с подтверждённым фактическим результатом от внешней системы.
                  Задания, закрытые оператором вручную без результата, сюда не попадают.
                </p>
              </div>

              {reportQuery.data && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums">
                  <div className="glass-panel rounded-xl p-3.5">
                    <div className="text-slate-400">Всего заданий</div>
                    <div className="mt-1 text-xl font-semibold text-white">{reportQuery.data.summary.total_tasks}</div>
                  </div>
                  <div className="glass-panel rounded-xl p-3.5">
                    <div className="text-slate-400">«Выполнено» у инициатора</div>
                    <div className="mt-1 text-xl font-semibold text-sky-300">
                      {reportQuery.data.summary.initiator_visible_completed}
                    </div>
                  </div>
                  <div className="glass-panel rounded-xl p-3.5 border-emerald-400/25">
                    <div className="text-emerald-200/80">Фактически с результатом</div>
                    <div className="mt-1 text-xl font-semibold text-emerald-300">
                      {reportQuery.data.summary.actual_result_completed}
                    </div>
                  </div>
                  <div className="glass-panel rounded-xl p-3.5 border-purple-400/25">
                    <div className="text-purple-200/80">Закрыто без результата</div>
                    <div className="mt-1 text-xl font-semibold text-purple-300">
                      {reportQuery.data.summary.manually_closed_without_result}
                    </div>
                  </div>
                </div>
              )}

              <div tabIndex={0} role="region" aria-label="Отчёт о выполнении" className="table-wrapper rounded-xl border border-white/10">
                <table className="si-table text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="p-3 font-medium">Поручение</th>
                      <th className="p-3 font-medium">Инициатор</th>
                      <th className="p-3 font-medium">Статус результата</th>
                      <th className="p-3 font-medium">Получен в системе</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.07]">
                    {reportQuery.data?.items.map((t) => (
                      <tr key={t.id} className="hover:bg-white/[0.04] transition-colors">
                        <td className="p-3">
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(t.id)}
                            className="font-medium text-slate-100 hover:text-sky-300 text-left cursor-pointer"
                          >
                            {t.title}
                          </button>
                        </td>
                        <td className="p-3 text-slate-300">{t.initiator_name}</td>
                        <td className="p-3 font-mono text-emerald-300">{t.actual_result_status}</td>
                        <td className="p-3 text-slate-400 tabular-nums">
                          {t.last_result_received_at ? new Date(t.last_result_received_at).toLocaleString() : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassPanel>
          </motion.div>
        )}

        {(tab === 'queue' || tab === 'reconciliation') && isPrivileged && (
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <OperatorEmulatorPanel mode={tab} onSelectTask={setSelectedTaskId} />
          </motion.div>
        )}
      </AnimatePresence>

      <TaskDetailDialog
        taskId={selectedTaskId}
        userRole={user.role}
        onClose={() => setSelectedTaskId(null)}
      />

      <footer className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
        <span className="inline-flex items-center gap-1.5">
          <Layers className="h-3.5 w-3.5" />
          Go + PostgreSQL + React + Glisse Liquid Glass + Motion
        </span>
        <span>SyncPulse Prototype</span>
      </footer>
      </div>
    </>
  );
}
