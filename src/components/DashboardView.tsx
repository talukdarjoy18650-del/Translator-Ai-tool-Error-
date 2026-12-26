import { useState } from 'react';
import {
  ArrowRight,
  Copy,
  Edit3,
  FileAudio,
  FileVideo,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { TARGET_LANGUAGES, getLanguageByCode } from '../shared/config';
import { formatDurationShort } from '../shared/mediaMath';
import type { DashboardSummary, ProjectRecord } from '../shared/types';
import { StatusText } from './StatusText';

export function DashboardView({
  dashboard,
  loading,
  quickTargetLang,
  onChangeQuickLang,
  onNewProject,
  onOpenProject,
  onCreateSample,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
}: {
  dashboard: DashboardSummary | null;
  loading: boolean;
  quickTargetLang: string;
  onChangeQuickLang: (code: string) => void;
  onNewProject: () => void;
  onOpenProject: (projectId: string) => void;
  onCreateSample: () => Promise<void>;
  onRenameProject: (project: ProjectRecord) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}) {
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);

  const handleSample = async () => {
    setSampleLoading(true);
    setSampleError(null);
    try {
      await onCreateSample();
    } catch (err) {
      setSampleError(err instanceof Error ? err.message : 'Could not create sample clip.');
    } finally {
      setSampleLoading(false);
    }
  };

  const stats = dashboard?.stats || {
    totalProjects: 0,
    activeJobs: 0,
    completedProjects: 0,
    failedProjects: 0,
    archivedProjects: 0,
    totalExports: 0,
  };

  const recentProjects = dashboard?.recentProjects || [];
  const activeProjects = dashboard?.activeProjects || [];

  return (
    <div className="space-y-6">
      {/* Welcome Hero Banner with Studio Backdrop */}
      <section className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-white/[0.08] bg-[#12161F]">
        <img
          src="/src/assets/images/studio_hero_backdrop_1798286164921.jpg"
          alt="Audio mastering console in dark studio"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0D12]/95 via-[#0B0D12]/80 to-[#0B0D12]/45" />
        <div className="relative p-6 md:p-7 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-medium text-indigo-300 tracking-wide">
              AI Video &amp; Audio Dubbing Studio
            </p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white [text-wrap:balance]">
              Translate, voice, and synchronize media in one timeline
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed max-w-xl">
              Upload video or audio files to extract speech, detect languages, translate naturally into Hindi, Bengali, English, and more, generate AI voices, and export synced media.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onNewProject}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-gradient-to-r from-indigo-500 to-blue-600 text-white text-sm font-medium hover:from-indigo-400 hover:to-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              New Project
            </button>
            <button
              type="button"
              disabled={sampleLoading}
              onClick={handleSample}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {sampleLoading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <FileVideo className="w-4 h-4 shrink-0" />}
              {sampleLoading ? 'Creating Demo...' : 'Try Sample Video'}
            </button>
          </div>
        </div>
        {sampleError && (
          <div className="relative px-6 pb-5">
            <div className="px-4 py-2.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200 text-sm">
              {sampleError}
            </div>
          </div>
        )}
      </section>

      {/* Real Database Statistics Row */}
      <section aria-label="Workspace statistics" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Projects', value: stats.totalProjects },
          { label: 'Active Jobs', value: stats.activeJobs },
          { label: 'Completed', value: stats.completedProjects },
          { label: 'Failed / Needs Retry', value: stats.failedProjects },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl p-5 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07]"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {item.label}
            </div>
            <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {loading ? '—' : item.value}
            </div>
          </div>
        ))}
      </section>

      {/* Upload CTA + Quick Target Language Selector */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        <div className="lg:col-span-2 rounded-xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
              <Upload className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Start a translation pipeline
              </h2>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 space-y-0.5">
                <p>Video: MP4, MKV, MOV, WEBM, AVI</p>
                <p>Audio: MP3, WAV, M4A, AAC, FLAC, OGG</p>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onNewProject}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-medium hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            Upload Media
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] flex flex-col justify-between gap-3">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            Quick Target Language
          </div>
          <div className="flex items-center gap-2">
            {TARGET_LANGUAGES.slice(0, 3).map((lang) => {
              const selected = quickTargetLang === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => onChangeQuickLang(lang.code)}
                  className={`flex-1 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                    selected
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-slate-50 dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  {lang.name}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Active Processing Jobs */}
      {activeProjects.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Active Processing Jobs
          </h2>
          <div className="divide-y divide-slate-200 dark:divide-white/[0.06] rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03] overflow-hidden">
            {activeProjects.map((proj) => (
              <button
                key={proj.id}
                type="button"
                onClick={() => onOpenProject(proj.id)}
                className="w-full px-5 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors text-left"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {proj.project_name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                    <span>{proj.media_type.toUpperCase()}</span>
                    <span aria-hidden="true">·</span>
                    <span>{getLanguageByCode(proj.target_language).name}</span>
                  </div>
                </div>
                <div className="w-40 hidden sm:block">
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 to-blue-500 transition-[width] duration-300"
                      style={{ width: `${Math.max(4, proj.progress)}%` }}
                    />
                  </div>
                </div>
                <span className="font-mono text-sm tabular-nums text-indigo-600 dark:text-indigo-300 shrink-0 w-12 text-right">
                  {proj.progress}%
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Recent Projects */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Recent Projects
          </h2>
          {recentProjects.length > 0 && (
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {recentProjects.length} shown
            </span>
          )}
        </div>

        {loading ? (
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03] divide-y divide-slate-200 dark:divide-white/[0.06]">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 px-5 flex items-center justify-between animate-pulse">
                <div className="h-4 w-48 bg-slate-200 dark:bg-white/[0.08] rounded" />
                <div className="h-4 w-24 bg-slate-200 dark:bg-white/[0.08] rounded" />
              </div>
            ))}
          </div>
        ) : recentProjects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.14] bg-white dark:bg-white/[0.02] p-7 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-xl bg-slate-100 dark:bg-white/[0.06] flex items-center justify-center text-slate-500 dark:text-slate-400">
              <FileAudio className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                No projects yet
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Upload a video or audio file to launch speech recognition, translation, voice synthesis, and timeline synchronization.
              </p>
            </div>
            <button
              type="button"
              onClick={onNewProject}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-500 transition-colors"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Create First Project
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/[0.07] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Project</th>
                  <th className="py-3 px-4">Languages</th>
                  <th className="py-3 px-4">Duration</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Progress</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-sm">
                {recentProjects.map((proj) => (
                  <tr
                    key={proj.id}
                    className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors"
                  >
                    <td className="py-3.5 px-5 min-w-[200px]">
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id)}
                        className="text-left group focus:outline-none"
                      >
                        <div className="font-medium text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-300 transition-colors flex items-center gap-2">
                          {proj.media_type === 'video' ? (
                            <FileVideo className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                          ) : (
                            <FileAudio className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate max-w-[240px]">{proj.project_name}</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 pl-6 truncate max-w-[240px]">
                          {proj.original_filename} · {proj.original_format}
                        </div>
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {getLanguageByCode(proj.detected_language || proj.source_language).name}
                      <span className="mx-1.5 text-slate-400">→</span>
                      {getLanguageByCode(proj.target_language).name}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDurationShort(proj.duration)}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                      <StatusText status={proj.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {proj.progress}%
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onRenameProject(proj)}
                          aria-label={`Rename ${proj.project_name}`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(proj.id)}
                          aria-label={`Duplicate ${proj.project_name}`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProject(proj.id)}
                          aria-label={`Delete ${proj.project_name}`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
