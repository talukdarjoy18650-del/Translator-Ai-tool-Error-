import {
  AudioLines,
  FolderKanban,
  History,
  LayoutDashboard,
  PlusCircle,
  Settings,
  X,
} from 'lucide-react';
import type { UserProfile } from '../shared/types';

export type NavSection =
  | 'dashboard'
  | 'new-project'
  | 'projects'
  | 'voices'
  | 'history'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-project', label: 'New Project', icon: PlusCircle },
  { id: 'projects', label: 'My Projects', icon: FolderKanban },
  { id: 'voices', label: 'Voice Studio', icon: AudioLines },
  { id: 'history', label: 'Translation History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  active,
  onNavigate,
  mobileOpen,
  onCloseMobile,
  user,
  activeJobCount,
}: {
  active: NavSection;
  onNavigate: (section: NavSection) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: UserProfile | null;
  activeJobCount: number;
}) {
  const content = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0E1118] border-r border-slate-200 dark:border-white/[0.07]">
      {/* Brand Wordmark */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-white/[0.06] shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-md"
        >
          <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-blue-600 flex items-center justify-center text-white shrink-0">
            <AudioLines className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            VocaDub
          </span>
        </button>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={onCloseMobile}
          className="lg:hidden p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Primary navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isActive
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'projects' && activeJobCount > 0 && (
                <span className="font-mono text-xs tabular-nums text-indigo-600 dark:text-indigo-300">
                  {activeJobCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Account Footer */}
      <div className="p-4 border-t border-slate-200 dark:border-white/[0.06] shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('settings');
            onCloseMobile();
          }}
          className="w-full flex items-center gap-3 p-2 -m-2 rounded-lg hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors text-left"
        >
          <div className="w-9 h-9 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0">
            <img
              src="/src/assets/images/avatar_producer_1798286166187.jpg"
              alt={user?.display_name || 'Producer'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {user?.display_name || 'Studio Workspace'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {user?.is_guest ? 'Local workspace' : user?.email || ''}
            </div>
          </div>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0">
        {content}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Close navigation backdrop"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
          />
          <div className="relative w-72 max-w-[82vw] h-full z-10">{content}</div>
        </div>
      )}
    </>
  );
}
