import { SUPPORTED_AUDIO_EXTENSIONS, SUPPORTED_VIDEO_EXTENSIONS } from './config.ts';
import type { MediaType, TaskRecord, TaskStatus, TaskType } from './types.ts';

export interface PipelineStepDef {
  order: number;
  type: TaskType;
  label: string;
  weight: number;
  videoOnly?: boolean;
}

export const PIPELINE_STEPS: PipelineStepDef[] = [
  { order: 1, type: 'file_upload', label: 'File Upload', weight: 8 },
  { order: 2, type: 'audio_extraction', label: 'Audio Extraction', weight: 8 },
  { order: 3, type: 'speech_recognition', label: 'Speech Recognition', weight: 10 },
  { order: 4, type: 'language_detection', label: 'Language Detection', weight: 5 },
  { order: 5, type: 'transcription', label: 'Transcription', weight: 10 },
  { order: 6, type: 'text_translation', label: 'Text Translation', weight: 12 },
  { order: 7, type: 'voice_generation', label: 'AI Voice Generation', weight: 20 },
  { order: 8, type: 'audio_synchronization', label: 'Audio Synchronization', weight: 9 },
  { order: 9, type: 'audio_replacement', label: 'Audio Replacement', weight: 6, videoOnly: true },
  { order: 10, type: 'video_rendering', label: 'Final Rendering', weight: 7, videoOnly: true },
  { order: 11, type: 'export', label: 'Export', weight: 5 },
];

export function getPipelineStepsForMedia(mediaType: MediaType): PipelineStepDef[] {
  return PIPELINE_STEPS.filter((step) => mediaType === 'video' || !step.videoOnly);
}

export function detectMediaTypeFromFilename(filename: string): MediaType | null {
  const lower = filename.trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = lower.slice(dot);
  if ((SUPPORTED_VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return 'video';
  if ((SUPPORTED_AUDIO_EXTENSIONS as readonly string[]).includes(ext)) return 'audio';
  return null;
}

export function getFileExtension(filename: string): string {
  const lower = filename.trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return '';
  return lower.slice(dot + 1);
}

export function calculatePipelineProgress(tasks: Pick<TaskRecord, 'task_type' | 'status' | 'progress'>[]): number {
  const activeTasks = tasks.filter((t) => t.status !== 'skipped');
  if (activeTasks.length === 0) return 0;

  let totalWeight = 0;
  let completedWeight = 0;

  for (const task of activeTasks) {
    const def = PIPELINE_STEPS.find((s) => s.type === task.task_type);
    const weight = def ? def.weight : 10;
    totalWeight += weight;

    if (task.status === 'completed') {
      completedWeight += weight;
    } else if (task.status === 'processing' || task.status === 'uploading') {
      const clamped = Math.max(0, Math.min(100, Number.isFinite(task.progress) ? task.progress : 0));
      completedWeight += weight * (clamped / 100);
    }
  }

  if (totalWeight <= 0) return 0;
  return Math.round(Math.max(0, Math.min(100, (completedWeight / totalWeight) * 100)));
}

export function computeTaskStats(tasks: TaskRecord[]): {
  completedTasks: number;
  pendingTasks: number;
  failedTasks: number;
  totalTasks: number;
  currentTask: TaskRecord | null;
  estimatedRemainingSeconds: number | null;
  processingSpeed: string | null;
} {
  const applicable = tasks.filter((t) => t.status !== 'skipped');
  const completedTasks = applicable.filter((t) => t.status === 'completed').length;
  const failedTasks = applicable.filter((t) => t.status === 'failed').length;
  const pendingTasks = applicable.filter(
    (t) => t.status === 'pending' || t.status === 'waiting' || t.status === 'cancelled',
  ).length;

  const currentTask =
    applicable.find((t) => t.status === 'processing' || t.status === 'uploading') ||
    applicable.find((t) => t.status === 'failed') ||
    applicable.find((t) => t.status === 'pending' || t.status === 'waiting') ||
    null;

  // Compute realistic ETA only from actual elapsed completed task timings
  let totalElapsedMs = 0;
  let timedCount = 0;
  for (const t of applicable) {
    if (t.status === 'completed' && t.started_at && t.completed_at) {
      const diff = Date.parse(t.completed_at) - Date.parse(t.started_at);
      if (Number.isFinite(diff) && diff > 0) {
        totalElapsedMs += diff;
        timedCount += 1;
      }
    }
  }

  const remainingCount = applicable.length - completedTasks;
  let estimatedRemainingSeconds: number | null = null;
  let processingSpeed: string | null = null;

  if (timedCount > 0 && remainingCount > 0 && applicable.some((t) => t.status === 'processing')) {
    const avgSec = totalElapsedMs / 1000 / timedCount;
    estimatedRemainingSeconds = Math.max(1, Math.round(avgSec * remainingCount));
    const tasksPerMin = 60 / Math.max(0.5, avgSec);
    processingSpeed = `${tasksPerMin.toFixed(1)} tasks/min`;
  } else if (timedCount > 0 && completedTasks === applicable.length) {
    estimatedRemainingSeconds = 0;
    const totalSec = Math.max(1, Math.round(totalElapsedMs / 1000));
    processingSpeed = `Finished in ${totalSec}s`;
  }

  return {
    completedTasks,
    pendingTasks,
    failedTasks,
    totalTasks: applicable.length,
    currentTask,
    estimatedRemainingSeconds,
    processingSpeed,
  };
}

export function deriveProjectStatus(tasks: TaskRecord[]): ProjectStatus {
  const applicable = tasks.filter((t) => t.status !== 'skipped');
  if (applicable.length === 0) return 'pending';
  if (applicable.some((t) => t.status === 'processing' || t.status === 'uploading')) return 'processing';
  if (applicable.some((t) => t.status === 'failed')) return 'failed';
  if (applicable.every((t) => t.status === 'completed')) return 'completed';
  if (applicable.some((t) => t.status === 'cancelled') && !applicable.some((t) => t.status === 'pending')) {
    return 'cancelled';
  }
  return 'pending';
}

export type ProjectStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';

export function nextResumableTask(tasks: TaskRecord[]): TaskRecord | null {
  const ordered = [...tasks].sort((a, b) => a.task_order - b.task_order);
  return (
    ordered.find(
      (t) =>
        t.status !== 'completed' &&
        t.status !== 'skipped',
    ) || null
  );
}

export function formatStatusLabel(status: TaskStatus | ProjectStatus | 'archived' | 'stale'): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'uploading':
      return 'Uploading';
    case 'processing':
      return 'Processing';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    case 'waiting':
      return 'Waiting';
    case 'skipped':
      return 'Skipped';
    case 'archived':
      return 'Archived';
    case 'stale':
      return 'Outdated';
    default:
      return String(status);
  }
}
