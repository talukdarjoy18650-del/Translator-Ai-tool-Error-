import { Download, ExternalLink } from 'lucide-react';
import { formatBytes } from '../shared/mediaMath';
import type { ExportRecord, ProjectRecord } from '../shared/types';
import { StatusText } from './StatusText';

export function HistoryView({
  exportsList,
  projects,
  onOpenProject,
}: {
  exportsList: ExportRecord[];
  projects: ProjectRecord[];
  onOpenProject: (projectId: string) => void;
}) {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Translation History
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Download completed exports and review processing history across all projects.
        </p>
      </div>

      {/* Exports Table */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          Exported Media
        </h2>
        {exportsList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.12] p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Completed video and audio exports will appear here.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/[0.07] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">File</th>
                  <th className="py-3 px-4">Format</th>
                  <th className="py-3 px-4">Quality</th>
                  <th className="py-3 px-4">Size</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-sm">
                {exportsList.map((exp) => (
                  <tr key={exp.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                    <td className="py-3.5 px-5">
                      <div className="font-medium text-slate-900 dark:text-white truncate max-w-[260px]">
                        {exp.output_filename}
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenProject(exp.project_id)}
                        className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline mt-0.5"
                      >
                        {exp.project_name || 'Open project'}
                      </button>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs uppercase text-slate-600 dark:text-slate-300">
                      {exp.output_format} {exp.codec && exp.codec !== exp.output_format ? `· ${exp.codec}` : ''}
                    </td>
                    <td className="py-3.5 px-4 text-xs capitalize text-slate-600 dark:text-slate-300">
                      {exp.quality}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {formatBytes(exp.file_size)}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <StatusText status={exp.status} />
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      {exp.status === 'completed' ? (
                        <a
                          href={`/api/exports/${exp.id}/download`}
                          download={exp.output_filename}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </a>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Processing History */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          Project History
        </h2>
        <div className="divide-y divide-slate-200 dark:divide-white/[0.06] rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03] overflow-hidden">
          {projects.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No projects processed yet.
            </div>
          ) : (
            projects.map((p) => (
              <div key={p.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {p.project_name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    Updated {new Date(p.updated_at).toLocaleString()} · {p.progress}%
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <StatusText status={p.status} className="text-xs" />
                  <button
                    type="button"
                    onClick={() => onOpenProject(p.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Open
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
