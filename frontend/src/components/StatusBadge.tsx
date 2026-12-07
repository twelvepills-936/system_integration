import { CheckCircle2, Clock, AlertTriangle, ShieldAlert, Wrench } from 'lucide-react';
import { Task } from '../types';

export function InitiatorStatusBadge({ task }: { task: Task }) {
  if (task.initiator_display_tone === 'green') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
        {task.initiator_display_status}
      </span>
    );
  }
  if (task.initiator_display_tone === 'red') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-400/10 px-2.5 py-0.5 text-xs font-medium text-rose-300 whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
        {task.initiator_display_status}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e9c46a]/35 bg-[#e9c46a]/10 px-2.5 py-0.5 text-xs font-medium text-[#f2e5c6] whitespace-nowrap">
      <Clock className="h-3.5 w-3.5 text-[#e9c46a] shrink-0" />
      {task.initiator_display_status}
    </span>
  );
}

export function TechnicalStatusBadge({ status }: { status: Task['delivery_status'] }) {
  const styles: Record<Task['delivery_status'], string> = {
    NEW: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
    DISPATCHING: 'border-[#748ffc]/40 bg-[#748ffc]/15 text-[#b5c4ff]',
    RETRYING: 'border-[#e9c46a]/40 bg-[#e9c46a]/10 text-[#f2e5c6]',
    ACCEPTED: 'border-emerald-400/35 bg-emerald-400/10 text-emerald-300',
    FAILED_PERMANENT: 'border-rose-400/40 bg-rose-400/15 text-rose-300',
    MANUALLY_CLOSED: 'border-violet-400/40 bg-violet-400/15 text-violet-300',
  };

  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium whitespace-nowrap ${styles[status]}`}>
      {status === 'FAILED_PERMANENT' && <ShieldAlert className="h-3 w-3 shrink-0" />}
      {status === 'MANUALLY_CLOSED' && <Wrench className="h-3 w-3 shrink-0" />}
      {status}
    </span>
  );
}
