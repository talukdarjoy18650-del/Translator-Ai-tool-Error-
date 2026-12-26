import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  AudioLines,
  Download,
  FileText,
  ListChecks,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { EMOTION_PRESETS, VOICE_LIBRARY, getLanguageByCode } from '../shared/config';
import { formatDurationShort } from '../shared/mediaMath';
import type { ProjectDetail, TranscriptSegment } from '../shared/types';
import { api } from '../lib/api';
import { PipelineTab } from './PipelineTab';
import { TranscriptEditorTab } from './TranscriptEditorTab';
import { TimelineEditorTab } from './TimelineEditorTab';
import { ExportTab } from './ExportTab';

type StudioTab = 'pipeline' | 'transcript' | 'timeline' | 'voices' | 'export';

export function ProjectWorkspace({
  initialDetail,
  h265Available,
  onBack,
  onProjectListDirty,
}: {
  initialDetail: ProjectDetail;
  h265Available: boolean;
  onBack: () => void;
  onProjectListDirty: () => void;
}) {
  const [detail, setDetail] = useState<ProjectDetail>(initialDetail);
  const [tab, setTab] = useState<StudioTab>(
    initialDetail.project.status === 'completed' ? 'timeline' : 'pipeline',
  );
  const [refreshing, setRefreshing] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [sseKey, setSseKey] = useState(0);

  const projectId = initialDetail.project.id;

  const fetchLatest = useCallback(async () => {
    const fresh = await api.getProject(projectId);
    setDetail(fresh);
    onProjectListDirty();
  }, [projectId, onProjectListDirty]);

  // Real-time Server-Sent Events subscription
  useEffect(() => {
    const es = new EventSource(`/api/projects/${projectId}/events`, { withCredentials: true });
    es.onmessage = () => {
      void fetchLatest();
    };
    es.onerror = () => {
      // Allow graceful reconnect via Refresh button
      es.close();
    };
    return () => {
      es.close();
    };
  }, [projectId, sseKey, fetchLatest]);

  // Lightweight backup poll only while actively processing
  useEffect(() => {
    if (detail.project.status !== 'processing') return;
    const timer = window.setInterval(() => {
      void fetchLatest();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [detail.project.status, fetchLatest]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await api.refreshProject(projectId);
      setDetail(res.detail);
      setSseKey((k) => k + 1); // Reconnect SSE stream!
      onProjectListDirty();
    } finally {
      setRefreshing(false);
    }
  };

  const handleStart = async () => {
    const res = await api.startProject(projectId);
    setDetail(res.detail);
    setSseKey((k) => k + 1);
    onProjectListDirty();
  };

  const handleRetry = async (taskType?: string) => {
    const res = await api.retryProject(projectId, taskType);
    setDetail(res.detail);
    setSseKey((k) => k + 1);
    onProjectListDirty();
  };

  const handleCancel = async () => {
    const res = await api.cancelProject(projectId);
    setDetail(res.detail);
    onProjectListDirty();
  };

  const handleReset = async () => {
    const fresh = await api.resetProject(projectId);
    setDetail(fresh);
    setConfirmReset(false);
    setTab('pipeline');
    onProjectListDirty();
  };

  const handleTranscriptsChanged = (segments: TranscriptSegment[]) => {
    setDetail((prev) => ({ ...prev, transcripts: segments }));
  };

  const handleVoiceSettingUpdate = async (patch: Record<string, unknown>) => {
    const updated = await api.updateProject(projectId, patch);
    setDetail(updated);
    onProjectListDirty();
  };

  const tabs: Array<{ id: StudioTab; label: string; icon: typeof ListChecks }> = [
    { id: 'pipeline', label: 'Pipeline', icon: ListChecks },
    { id: 'transcript', label: 'Transcript', icon: FileText },
    { id: 'timeline', label: 'Timeline', icon: SlidersHorizontal },
    { id: 'voices', label: 'Voices', icon: AudioLines },
    { id: 'export', label: 'Export', icon: Download },
  ];

  const { project } = detail;

  return (
    <div className="space-y-6">
      {/* Workspace Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-white/[0.07]">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to projects"
            className="mt-0.5 p-2 rounded-lg border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white truncate">
              {project.project_name}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{project.media_type.toUpperCase()}</span>
              <span aria-hidden="true">·</span>
              <span>{project.original_format}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatDurationShort(project.duration)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {getLanguageByCode(project.detected_language || project.source_language).name} →{' '}
                {getLanguageByCode(project.target_language).name}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/[0.08] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh &amp; Recover
          </button>
          <button
            type="button"
            disabled={project.status === 'processing'}
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-200 dark:border-rose-500/30 text-xs font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 whitespace-nowrap disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Project
          </button>
        </div>
      </div>

      {/* Studio Sub-Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-white/[0.05] w-fit max-w-full overflow-x-auto">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white dark:bg-[#181D29] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Active Studio Tab */}
      {tab === 'pipeline' && (
        <PipelineTab detail={detail} onStart={handleStart} onRetry={handleRetry} onCancel={handleCancel} />
      )}
      {tab === 'transcript' && (
        <TranscriptEditorTab
          detail={detail}
          onTranscriptsChanged={handleTranscriptsChanged}
          onProjectUpdated={setDetail}
        />
      )}
      {tab === 'timeline' && (
        <TimelineEditorTab
          detail={detail}
          onTranscriptsChanged={handleTranscriptsChanged}
          onProjectUpdated={setDetail}
        />
      )}
      {tab === 'voices' && (
        <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] space-y-5 max-w-3xl">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Project Voice Settings
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Changes apply to newly generated or regenerated segments without re-processing unchanged audio.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Default Voice</span>
              <select
                value={project.default_voice_id}
                onChange={(e) => handleVoiceSettingUpdate({ default_voice_id: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
              >
                {VOICE_LIBRARY.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.style} ({v.gender})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Emotion / Style</span>
              <select
                value={project.voice_emotion}
                onChange={(e) => handleVoiceSettingUpdate({ voice_emotion: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
              >
                {EMOTION_PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Speaking Speed ({project.voice_speed.toFixed(2)}x)
              </span>
              <input
                type="range"
                min={0.75}
                max={1.45}
                step={0.05}
                value={project.voice_speed}
                onChange={(e) => handleVoiceSettingUpdate({ voice_speed: Number(e.target.value) })}
                className="w-full accent-indigo-500 mt-2"
              />
            </label>
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Stability ({Math.round(project.voice_stability * 100)}%)
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={project.voice_stability}
                onChange={(e) => handleVoiceSettingUpdate({ voice_stability: Number(e.target.value) })}
                className="w-full accent-indigo-500 mt-2"
              />
            </label>
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Similarity ({Math.round(project.voice_similarity * 100)}%)
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={project.voice_similarity}
                onChange={(e) => handleVoiceSettingUpdate({ voice_similarity: Number(e.target.value) })}
                className="w-full accent-indigo-500 mt-2"
              />
            </label>
          </div>
        </section>
      )}
      {tab === 'export' && (
        <ExportTab
          detail={detail}
          h265Available={h265Available}
          onExportCreated={(list) => setDetail((prev) => ({ ...prev, exports: list }))}
        />
      )}

      {/* Reset Project Confirmation Modal */}
      {confirmReset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141822] border border-slate-200 dark:border-white/[0.1] p-6 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              Reset Project Pipeline?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              This will clear generated transcripts, translations, and synthesized audio segments while keeping your original uploaded file intact.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium"
              >
                Reset Project
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
