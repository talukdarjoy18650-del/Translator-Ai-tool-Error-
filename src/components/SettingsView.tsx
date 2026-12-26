import { useState } from 'react';
import { Check, LogOut, Moon, Sun, User } from 'lucide-react';
import {
  EMOTION_PRESETS,
  SUPPORTED_LANGUAGES,
  TARGET_LANGUAGES,
  VOICE_LIBRARY,
} from '../shared/config';
import type { DashboardSummary, ExportFormat, QualityPreset, UserProfile, UserSettings } from '../shared/types';
import { api } from '../lib/api';

export function SettingsView({
  user,
  settings,
  serviceStatus,
  onSettingsUpdated,
  onAuthChanged,
}: {
  user: UserProfile | null;
  settings: UserSettings;
  serviceStatus: DashboardSummary['serviceStatus'] | null;
  onSettingsUpdated: (next: UserSettings) => void;
  onAuthChanged: (data: { user: UserProfile; settings: UserSettings }) => void;
}) {
  const [form, setForm] = useState<UserSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    try {
      const updated = await api.updateSettings(form);
      onSettingsUpdated(updated);
      setSavedMsg('Preferences saved');
      window.setTimeout(() => setSavedMsg(null), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res =
        authMode === 'login'
          ? await api.login(email, password)
          : await api.register(email, password, displayName);
      onAuthChanged({ user: res.user, settings: res.settings });
      setEmail('');
      setPassword('');
      setDisplayName('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    const res = await api.logout();
    onAuthChanged({ user: res.user, settings: res.settings });
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Configure default translation languages, voice delivery, export preferences, theme, and account.
        </p>
      </div>

      {/* Preferences */}
      <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Default Studio Preferences
          </h2>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, theme: 'dark' }))}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                form.theme === 'dark'
                  ? 'bg-white dark:bg-[#181D29] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              Dark
            </button>
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, theme: 'light' }))}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                form.theme === 'light'
                  ? 'bg-white dark:bg-[#181D29] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              Light
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Default Source Language</span>
            <select
              value={form.default_source_language}
              onChange={(e) => setForm((f) => ({ ...f, default_source_language: e.target.value }))}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Default Target Language</span>
            <select
              value={form.default_target_language}
              onChange={(e) => setForm((f) => ({ ...f, default_target_language: e.target.value }))}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Default AI Voice</span>
            <select
              value={form.default_voice_id}
              onChange={(e) => setForm((f) => ({ ...f, default_voice_id: e.target.value }))}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              {VOICE_LIBRARY.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.style}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Default Voice Style</span>
            <select
              value={form.default_voice_emotion}
              onChange={(e) => setForm((f) => ({ ...f, default_voice_emotion: e.target.value }))}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              {EMOTION_PRESETS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Default Export Format</span>
            <select
              value={form.default_export_format}
              onChange={(e) => setForm((f) => ({ ...f, default_export_format: e.target.value as ExportFormat }))}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              <option value="mp4">MP4 (Video)</option>
              <option value="mp3">MP3 (Audio)</option>
              <option value="wav">WAV (Lossless Audio)</option>
              <option value="m4a">M4A (AAC Audio)</option>
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Default Video Quality</span>
            <select
              value={form.default_video_quality}
              onChange={(e) => setForm((f) => ({ ...f, default_video_quality: e.target.value as QualityPreset }))}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              <option value="high">High (Original Quality)</option>
              <option value="balanced">Balanced</option>
              <option value="compact">Compact File Size</option>
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Default Voice Speed ({form.default_voice_speed.toFixed(2)}x)
            </span>
            <input
              type="range"
              min={0.75}
              max={1.45}
              step={0.05}
              value={form.default_voice_speed}
              onChange={(e) => setForm((f) => ({ ...f, default_voice_speed: Number(e.target.value) }))}
              className="w-full mt-2 accent-indigo-500"
            />
          </label>

          <label className="flex items-center gap-2.5 pt-6 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.auto_save}
              onChange={(e) => setForm((f) => ({ ...f, auto_save: e.target.checked }))}
              className="accent-indigo-600"
            />
            Auto-save transcript edits
          </label>
        </div>

        <div className="flex items-center gap-4 pt-2 border-t border-slate-200 dark:border-white/[0.06]">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
          {savedMsg && (
            <span className="inline-flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400">
              <Check className="w-4 h-4" />
              {savedMsg}
            </span>
          )}
        </div>
      </section>

      {/* Account Isolation */}
      <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-white/[0.06] flex items-center justify-center text-slate-600 dark:text-slate-300">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Workspace Account
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {user?.is_guest
                  ? 'Currently using the local studio workspace. Sign in or create an account to keep projects separate.'
                  : `Signed in as ${user?.display_name} (${user?.email})`}
              </p>
            </div>
          </div>
          {!user?.is_guest && (
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.06]"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          )}
        </div>

        {user?.is_guest && (
          <form onSubmit={handleAuthSubmit} className="space-y-4 pt-3 border-t border-slate-200 dark:border-white/[0.06]">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-white/[0.05] w-fit">
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                  authMode === 'login' ? 'bg-white dark:bg-[#181D29] text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('register')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                  authMode === 'register' ? 'bg-white dark:bg-[#181D29] text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {authMode === 'register' && (
                <input
                  type="text"
                  required
                  placeholder="Display name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
                />
              )}
              <input
                type="email"
                required
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="Password (min 6 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
              />
            </div>
            {authError && <p className="text-xs text-rose-600 dark:text-rose-400">{authError}</p>}
            <button
              type="submit"
              disabled={authBusy}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-60"
            >
              {authBusy ? 'Please wait...' : authMode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>
        )}
      </section>

      {/* Read-only Processing Engine Info (no API key fields!) */}
      {serviceStatus && (
        <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Configured Media &amp; AI Services
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All AI credentials are managed securely on the server. Add or update keys in the Settings &gt; Secrets panel if needed.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 text-xs">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Media Engine</div>
              <div className="font-medium text-slate-900 dark:text-white mt-0.5">
                {serviceStatus.ffmpegAvailable ? 'FFmpeg Ready' : 'Unavailable'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Speech Recognition</div>
              <div className="font-medium text-slate-900 dark:text-white mt-0.5">
                {serviceStatus.geminiConfigured ? 'Connected' : 'Key Required'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">H.265 Encoding</div>
              <div className="font-medium text-slate-900 dark:text-white mt-0.5">
                {serviceStatus.h265Available ? 'Supported' : 'H.264 Fallback'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Audio Export</div>
              <div className="font-medium text-slate-900 dark:text-white mt-0.5">
                MP3, WAV, M4A
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
