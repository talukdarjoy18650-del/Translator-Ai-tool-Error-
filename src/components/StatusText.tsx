import { AlertCircle, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import { formatStatusLabel } from '../shared/pipeline';
import type { ProjectStatus, TaskStatus } from '../shared/types';

export function StatusText({ status, className = '' }: { status: TaskStatus | ProjectStatus | 'stale'; className?: string }) {
  const label = formatStatusLabel(status);
  switch (status) {
    case 'completed':
      return (
        <span className={`inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium whitespace-nowrap ${className}`}>
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {label}
        </span>
      );
    case 'processing':
    case 'uploading':
      return (
        <span className={`inline-flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-medium whitespace-nowrap ${className}`}>
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
          {label}
        </span>
      );
    case 'failed':
      return (
        <span className={`inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-medium whitespace-nowrap ${className}`}>
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {label}
        </span>
      );
    case 'cancelled':
      return (
        <span className={`inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap ${className}`}>
          <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {label}
        </span>
      );
    case 'stale':
      return (
        <span className={`inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium whitespace-nowrap ${className}`}>
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {label}
        </span>
      );
    default:
      return (
        <span className={`inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap ${className}`}>
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {label}
        </span>
      );
  }
}
