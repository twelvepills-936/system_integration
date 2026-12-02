import { CheckCircle2, Clock, AlertTriangle, ShieldAlert, Wrench } from 'lucide-react';
import { Task } from '../types';

export function InitiatorStatusBadge({ task }: { task: Task }) {
  if (task.initiator_display_tone === 'green') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        {task.initiator_display_status}
      </span>
    );
  }
  if (task.initiator_display_tone === 'red') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-300">
        <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
        {task.initiator_display_status}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300">
      <Clock className="h-3.5 w-3.5 animate-pulse text-amber-400" />
      {task.initiator_display_status}
    </span>
  );
}

export function TechnicalStatusBadge({ status }: { status: Task['delivery_status'] }) {
  const styles: Record<Task['delivery_status'], string> = {
    NEW: 'border-sky-400/30 bg-sky-500/15 text-sky-300',
    DISPATCHING: 'border-indigo-400/30 bg-indigo-500/15 text-indigo-300',
    RETRYING: 'border-amber-400/35 bg-amber-500/15 text-amber-300',
    ACCEPTED: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300',
    FAILED_PERMANENT: 'border-rose-400/35 bg-rose-500/15 text-rose-300',
    MANUALLY_CLOSED: 'border-purple-400/35 bg-purple-500/15 text-purple-300',
  };

  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${styles[status]}`}>
      {status === 'FAILED_PERMANENT' && <ShieldAlert className="h-3 w-3" />}
      {status === 'MANUALLY_CLOSED' && <Wrench className="h-3 w-3" />}
      {status}
    </span>
  );
}
