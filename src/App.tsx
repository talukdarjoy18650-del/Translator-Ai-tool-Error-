import { useCallback, useEffect, useState } from 'react';
import { Menu, Moon, Sun } from 'lucide-react';
import { api } from './lib/api';
import type {
  DashboardSummary,
  ExportRecord,
  ProjectDetail,
  ProjectRecord,
  UserProfile,
  UserSettings,
} from './shared/types';
import { Sidebar, type NavSection } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { NewProjectView } from './components/NewProjectView';
import { ProjectsView } from './components/ProjectsView';
import { VoiceStudioView } from './components/VoiceStudioView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { ProjectWorkspace } from './components/ProjectWorkspace';

export default function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [exportsList, setExportsList] = useState<ExportRecord[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [quickTargetLang, setQuickTargetLang] = useState('hi');

  const [renameTarget, setRenameTarget] = useState<ProjectRecord | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const applyTheme = useCallback((theme: 'dark' | 'light') => {
    const html = document.documentElement;
    if (theme === 'dark') html.classList.add('dark');
    else html.classList.remove('dark');
  }, []);

  const refreshAll = useCallback(async () => {
    const [dash, projRes, expRes] = await Promise.all([
      api.getDashboard(),
      api.listProjects(),
      api.listExports(),
    ]);
    setDashboard(dash);
    setProjects(projRes.projects);
    setExportsList(expRes.exports);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const me = await api.getMe();
        if (!mounted) return;
        setUser(me.user);
        setSettings(me.settings);
        setQuickTargetLang(me.settings.default_target_language || 'hi');
        applyTheme(me.settings.theme || 'dark');
        await refreshAll();
      } catch (err) {
        console.error('Initialization failed:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [applyTheme, refreshAll]);

  // Refresh dashboard gently when active jobs exist
  useEffect(() => {
    if (!dashboard || dashboard.stats.activeJobs === 0) return;
    const t = window.setInterval(() => {
      void refreshAll();
    }, 3500);
    return () => window.clearInterval(t);
  }, [dashboard, refreshAll]);

  const handleToggleTheme = async () => {
    const nextTheme = settings?.theme === 'light' ? 'dark' : 'light';
    applyTheme(nextTheme);
    if (settings) {
      const updated = await api.updateSettings({ theme: nextTheme });
      setSettings(updated);
    }
  };

  const handleOpenProject = async (id: string) => {
    const detail = await api.getProject(id);
    setActiveProject(detail);
  };

  const handleNavigate = (next: NavSection) => {
    setActiveProject(null);
    setSection(next);
    void refreshAll();
  };

  const handleProjectCreated = (detail: ProjectDetail) => {
    setActiveProject(detail);
    void refreshAll();
  };

  const handleCreateSample = async () => {
    const detail = await api.createSampleProject(
      quickTargetLang,
      settings?.default_voice_id || 'Kore',
    );
    setActiveProject(detail);
    await refreshAll();
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameDraft.trim()) return;
    await api.updateProject(renameTarget.id, { project_name: renameDraft.trim() });
    setRenameTarget(null);
    await refreshAll();
  };

  const handleDuplicate = async (id: string) => {
    await api.duplicateProject(id);
    await refreshAll();
  };

  const handleToggleArchive = async (project: ProjectRecord) => {
    await api.updateProject(project.id, { archived: !project.archived });
    await refreshAll();
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTargetId) return;
    await api.deleteProject(deleteTargetId);
    if (activeProject?.project.id === deleteTargetId) {
      setActiveProject(null);
    }
    setDeleteTargetId(null);
    await refreshAll();
  };

  const handleSaveDefaultVoice = async (voiceId: string, speed: number, emotion: string) => {
    const updated = await api.updateSettings({
      default_voice_id: voiceId,
      default_voice_speed: speed,
      default_voice_emotion: emotion,
    });
    setSettings(updated);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100">
      <Sidebar
        active={section}
        onNavigate={handleNavigate}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        user={user}
        activeJobCount={dashboard?.stats.activeJobs || 0}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Utility Header */}
        <header className="h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-white/[0.07] bg-white/80 dark:bg-[#0B0D12]/80 backdrop-blur-md sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
              {activeProject
                ? `Studio / ${activeProject.project.project_name}`
                : section === 'dashboard'
                  ? 'Dashboard'
                  : section === 'new-project'
                    ? 'New Project'
                    : section === 'projects'
                      ? 'My Projects'
                      : section === 'voices'
                        ? 'Voice Studio'
                        : section === 'history'
                          ? 'Translation History'
                          : 'Settings'}
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label="Toggle color theme"
            className="p-2 rounded-lg border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] shrink-0"
          >
            {settings?.theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-[1440px] w-full mx-auto">
          {activeProject ? (
            <ProjectWorkspace
              initialDetail={activeProject}
              h265Available={Boolean(dashboard?.serviceStatus.h265Available)}
              onBack={() => {
                setActiveProject(null);
                void refreshAll();
              }}
              onProjectListDirty={() => {
                void refreshAll();
              }}
            />
          ) : section === 'dashboard' ? (
            <DashboardView
              dashboard={dashboard}
              loading={loading}
              quickTargetLang={quickTargetLang}
              onChangeQuickLang={(code) => setQuickTargetLang(code)}
              onNewProject={() => setSection('new-project')}
              onOpenProject={handleOpenProject}
              onCreateSample={handleCreateSample}
              onRenameProject={(p) => {
                setRenameTarget(p);
                setRenameDraft(p.project_name);
              }}
              onDuplicateProject={handleDuplicate}
              onDeleteProject={(id) => setDeleteTargetId(id)}
            />
          ) : section === 'new-project' ? (
            <NewProjectView
              settings={settings}
              initialTargetLang={quickTargetLang}
              onProjectCreated={handleProjectCreated}
            />
          ) : section === 'projects' ? (
            <ProjectsView
              projects={projects}
              onNewProject={() => setSection('new-project')}
              onOpenProject={handleOpenProject}
              onRenameProject={(p) => {
                setRenameTarget(p);
                setRenameDraft(p.project_name);
              }}
              onDuplicateProject={handleDuplicate}
              onToggleArchive={handleToggleArchive}
              onDeleteProject={(id) => setDeleteTargetId(id)}
            />
          ) : section === 'voices' ? (
            <VoiceStudioView
              settings={settings}
              onSaveDefaultVoice={handleSaveDefaultVoice}
            />
          ) : section === 'history' ? (
            <HistoryView
              exportsList={exportsList}
              projects={projects}
              onOpenProject={handleOpenProject}
            />
          ) : settings ? (
            <SettingsView
              user={user}
              settings={settings}
              serviceStatus={dashboard?.serviceStatus || null}
              onSettingsUpdated={(next) => {
                setSettings(next);
                applyTheme(next.theme);
                setQuickTargetLang(next.default_target_language);
              }}
              onAuthChanged={(data) => {
                setUser(data.user);
                setSettings(data.settings);
                applyTheme(data.settings.theme);
                setActiveProject(null);
                void refreshAll();
              }}
            />
          ) : null}
        </main>
      </div>

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141822] border border-slate-200 dark:border-white/[0.1] p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              Rename Project
            </h3>
            <input
              type="text"
              autoFocus
              required
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.12] text-sm text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141822] border border-slate-200 dark:border-white/[0.1] p-6 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              Delete Project?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              This will permanently remove the uploaded media, transcripts, synthesized voice segments, and exports for this project.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTargetId(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirm}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium"
              >
                Delete Project
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
