import { useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Copy,
  Edit3,
  FileAudio,
  FileVideo,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { getLanguageByCode } from '../shared/config';
import { formatBytes, formatDurationShort } from '../shared/mediaMath';
import type { ProjectRecord } from '../shared/types';
import { StatusText } from './StatusText';

type FilterTab = 'all' | 'processing' | 'completed' | 'failed' | 'archived';

export function ProjectsView({
  projects,
  onNewProject,
  onOpenProject,
  onRenameProject,
  onDuplicateProject,
  onToggleArchive,
  onDeleteProject,
}: {
  projects: ProjectRecord[];
  onNewProject: () => void;
  onOpenProject: (id: string) => void;
  onRenameProject: (project: ProjectRecord) => void;
  onDuplicateProject: (id: string) => void;
  onToggleArchive: (project: ProjectRecord) => void;
  onDeleteProject: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<FilterTab>('all');

  const filtered = projects.filter((p) => {
    const matchesSearch =
      !search.trim() ||
      p.project_name.toLowerCase().includes(search.toLowerCase()) ||
      p.original_filename.toLowerCase().includes(search.toLowerCase());
    if (!matchesSearch) return false;
    if (tab === 'archived') return p.archived;
    if (p.archived) return false;
    if (tab === 'all') return true;
    return p.status === tab;
  });

  const tabs: Array<{ id: FilterTab; label: string }> = [
    { id: 'all', label: 'All Projects' },
    { id: 'processing', label: 'Active' },
    { id: 'completed', label: 'Completed' },
    { id: 'failed', label: 'Failed' },
    { id: 'archived', label: 'Archived' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            My Projects
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage, reopen, duplicate, archive, or delete your translation projects.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewProject}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-gradient-to-r from-indigo-500 to-blue-600 text-white text-sm font-medium hover:from-indigo-400 hover:to-blue-500 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Project
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-white/[0.05] overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === t.id
                  ? 'bg-white dark:bg-[#181D29] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects..."
            aria-label="Search projects"
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-white dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.12] p-12 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No projects match the current filter.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-white/[0.07] text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Project</th>
                <th className="py-3 px-4">Languages</th>
                <th className="py-3 px-4">Size / Duration</th>
                <th className="py-3 px-4">Created</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Progress</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-sm">
              {filtered.map((proj) => (
                <tr key={proj.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors">
                  <td className="py-3.5 px-5 min-w-[200px]">
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj.id)}
                      className="text-left group flex items-center gap-2.5 focus:outline-none"
                    >
                      {proj.media_type === 'video' ? (
                        <FileVideo className="w-4 h-4 text-indigo-500 shrink-0" />
                      ) : (
                        <FileAudio className="w-4 h-4 text-blue-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-300 truncate max-w-[240px]">
                          {proj.project_name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[240px]">
                          {proj.original_filename}
                        </div>
                      </div>
                    </button>
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                    {getLanguageByCode(proj.detected_language || proj.source_language).name} → {getLanguageByCode(proj.target_language).name}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    {formatBytes(proj.original_file_size)} · {formatDurationShort(proj.duration)}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {new Date(proj.created_at).toLocaleDateString()}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                    <StatusText status={proj.status} />
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                    {proj.progress}%
                  </td>
                  <td className="py-3.5 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Rename ${proj.project_name}`}
                        onClick={() => onRenameProject(proj)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Duplicate ${proj.project_name}`}
                        onClick={() => onDuplicateProject(proj.id)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={proj.archived ? `Restore ${proj.project_name}` : `Archive ${proj.project_name}`}
                        onClick={() => onToggleArchive(proj)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                      >
                        {proj.archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${proj.project_name}`}
                        onClick={() => onDeleteProject(proj.id)}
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
    </div>
  );
}
