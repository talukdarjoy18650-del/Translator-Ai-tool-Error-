import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Loader2,
  Play,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import type { ProjectDetail, TaskRecord } from '../shared/types';
import { ProgressRing } from './ProgressRing';
import { StatusText } from './StatusText';

function TaskIcon({ status }: { status: TaskRecord['status'] }) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />;
    case 'processing':
    case 'uploading':
      return <Loader2 className="w-4 h-4 text-indigo-500 animate-spin shrink-0" aria-hidden="true" />;
    case 'failed':
      return <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" aria-hidden="true" />;
    case 'cancelled':
      return <XCircle className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />;
    default:
      return <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" aria-hidden="true" />;
  }
}

export function PipelineTab({
  detail,
  onStart,
  onRetry,
  onCancel,
}: {
  detail: ProjectDetail;
  onStart: () => Promise<void>;
  onRetry: (taskType?: string) => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const { project, tasks, stats } = detail;
  const isRunning = project.status === 'processing';
  const hasFailed = project.status === 'failed' || stats.failedTasks > 0;
  const canStart = project.status === 'pending' || project.status === 'cancelled';

  return (
    <div className="space-y-6">
      {/* Top Real-Time Progress Card */}
      <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] flex flex-col md:flex-row items-start md:items-center gap-6 md:gap-8">
        <ProgressRing value={project.progress} size={132} label="Overall" />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Overall Progress
              </div>
              <div className="text-xl font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums font-mono">
                {project.progress}% —{' '}
                <span className="font-sans text-base font-medium">
                  {stats.currentTask ? stats.currentTask.label : project.status === 'completed' ? 'All tasks complete' : 'Ready'}
                </span>
              </div>
            </div>
            <StatusText status={project.status} className="text-sm" />
          </div>

          {/* Animated Horizontal Progress Bar */}
          <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                hasFailed
                  ? 'bg-rose-500'
                  : project.status === 'completed'
                    ? 'bg-emerald-500'
                    : 'bg-gradient-to-r from-indigo-500 to-blue-500'
              }`}
              style={{ width: `${Math.max(project.progress, isRunning ? 3 : 0)}%` }}
            />
          </div>

          {/* Real Computed Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Completed Tasks</div>
              <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {stats.completedTasks} / {stats.totalTasks}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Pending / Waiting</div>
              <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {stats.pendingTasks}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Failed</div>
              <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {stats.failedTasks}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Est. Remaining</div>
              <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {stats.estimatedRemainingSeconds !== null
                  ? stats.estimatedRemainingSeconds === 0
                    ? 'Done'
                    : `${stats.estimatedRemainingSeconds}s`
                  : stats.processingSpeed || '—'}
              </div>
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isRunning && (
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
              >
                <Square className="w-3.5 h-3.5" />
                Cancel Processing
              </button>
            )}
            {canStart && (
              <button
                type="button"
                onClick={onStart}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-blue-600 text-white text-xs font-medium hover:from-indigo-400 hover:to-blue-500"
              >
                <Play className="w-3.5 h-3.5" />
                Start Pipeline
              </button>
            )}
            {hasFailed && !isRunning && (
              <button
                type="button"
                onClick={() => onRetry()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry Failed Task
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Error Recovery Banner */}
      {project.error_message && (
        <div className="rounded-xl p-4 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-rose-800 dark:text-rose-200">
                Processing paused
              </div>
              <p className="text-sm text-rose-700 dark:text-rose-300 leading-relaxed">
                {project.error_message}
              </p>
              <p className="text-xs text-rose-600/80 dark:text-rose-300/80">
                All previously completed steps and uploaded media have been preserved safely.
              </p>
            </div>
          </div>
          {!isRunning && (
            <button
              type="button"
              onClick={() => onRetry()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry Now
            </button>
          )}
        </div>
      )}

      {/* Ordered Task Checklist */}
      <section className="rounded-2xl bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-white/[0.06] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Sequential Processing Queue
          </h2>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {project.media_type === 'video' ? '11 video steps' : '9 audio steps'}
          </span>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="mt-0.5">
                  <TaskIcon status={task.status} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-white">
                      {task.label}
                    </span>
                    <span className="text-xs text-slate-400">—</span>
                    <span className="text-xs capitalize text-slate-500 dark:text-slate-400">
                      {task.status}
                    </span>
                  </div>
                  {(task.error_message || task.message) && (
                    <p
                      className={`text-xs mt-0.5 ${
                        task.error_message
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {task.error_message || task.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0 pl-7 sm:pl-0">
                {task.status === 'processing' && (
                  <div className="w-24 h-1.5 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 transition-[width] duration-200"
                      style={{ width: `${Math.max(6, task.progress)}%` }}
                    />
                  </div>
                )}
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 w-9 text-right">
                  {task.progress}%
                </span>
                {task.status === 'failed' && !isRunning && (
                  <button
                    type="button"
                    onClick={() => onRetry(task.task_type)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-white/[0.12] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Retry
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
