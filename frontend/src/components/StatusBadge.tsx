import { CheckCircle2, Clock, AlertTriangle, ShieldAlert, Wrench } from 'lucide-react';
import { Task } from '../types';

export function InitiatorStatusBadge({ task }: { task: Task }) {
  if (task.initiator_display_tone === 'green') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
        {task.initiator_display_status}
      </span>
    );
  }
  if (task.initiator_display_tone === 'red') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
        {task.initiator_display_status}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 whitespace-nowrap">
      <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
      {task.initiator_display_status}
    </span>
  );
}

export function TechnicalStatusBadge({ status }: { status: Task['delivery_status'] }) {
  const styles: Record<Task['delivery_status'], string> = {
    NEW: 'border-sky-200 bg-sky-50 text-sky-700',
    DISPATCHING: 'border-indigo-200 bg-indigo-50 text-indigo-700',
    RETRYING: 'border-amber-200 bg-amber-50 text-amber-700',
    ACCEPTED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    FAILED_PERMANENT: 'border-rose-200 bg-rose-50 text-rose-700',
    MANUALLY_CLOSED: 'border-violet-200 bg-violet-50 text-violet-700',
  };

  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium whitespace-nowrap ${styles[status]}`}>
      {status === 'FAILED_PERMANENT' && <ShieldAlert className="h-3 w-3 shrink-0" />}
      {status === 'MANUALLY_CLOSED' && <Wrench className="h-3 w-3 shrink-0" />}
      {status}
    </span>
  );
}
