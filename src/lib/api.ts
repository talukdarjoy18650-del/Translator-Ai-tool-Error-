import type {
  DashboardSummary,
  ExportFormat,
  ExportRecord,
  LanguageConfig,
  ProjectDetail,
  ProjectRecord,
  QualityPreset,
  TranscriptSegment,
  UserProfile,
  UserSettings,
  VideoCodec,
  VoiceConfig,
} from '../shared/types';

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = {
    'X-Requested-With': 'VocaDubStudio',
    ...extra,
  };
  if (inMemoryAuthToken) {
    h.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  return h;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = authHeaders(
    init?.body && !(init.body instanceof FormData)
      ? { 'Content-Type': 'application/json', ...(init?.headers as Record<string, string> | undefined) }
      : (init?.headers as Record<string, string> | undefined),
  );
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // Keep default status error
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export interface AppConfig {
  languages: LanguageConfig[];
  voices: VoiceConfig[];
  maxUploadBytes: number;
  serviceStatus: DashboardSummary['serviceStatus'];
}

export const api = {
  // Auth
  async getMe(): Promise<{ user: UserProfile; token: string; settings: UserSettings }> {
    const res = await requestJson<{ user: UserProfile; token: string; settings: UserSettings }>('/api/auth/me');
    if (res.token) setAuthToken(res.token);
    return res;
  },
  async login(email: string, password: string) {
    const res = await requestJson<{ user: UserProfile; token: string; settings: UserSettings }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (res.token) setAuthToken(res.token);
    return res;
  },
  async register(email: string, password: string, displayName: string) {
    const res = await requestJson<{ user: UserProfile; token: string; settings: UserSettings }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    });
    if (res.token) setAuthToken(res.token);
    return res;
  },
  async logout() {
    const res = await requestJson<{ user: UserProfile; token: string; settings: UserSettings }>('/api/auth/logout', {
      method: 'POST',
    });
    setAuthToken(res.token || null);
    return res;
  },

  // Config & Dashboard
  getConfig: () => requestJson<AppConfig>('/api/config'),
  getDashboard: () => requestJson<DashboardSummary>('/api/dashboard'),

  // Settings
  getSettings: () => requestJson<UserSettings>('/api/settings'),
  updateSettings: (patch: Partial<UserSettings>) =>
    requestJson<UserSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Projects
  listProjects: () => requestJson<{ projects: ProjectRecord[] }>('/api/projects'),
  getProject: (id: string) => requestJson<ProjectDetail>(`/api/projects/${id}`),
  updateProject: (id: string, patch: Record<string, unknown>) =>
    requestJson<ProjectDetail>(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  duplicateProject: (id: string) =>
    requestJson<ProjectDetail>(`/api/projects/${id}/duplicate`, { method: 'POST' }),
  deleteProject: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  createSampleProject: (targetLanguage: string, voiceId: string) =>
    requestJson<ProjectDetail>('/api/projects/sample', {
      method: 'POST',
      body: JSON.stringify({ targetLanguage, voiceId }),
    }),

  // Pipeline controls
  startProject: (id: string) =>
    requestJson<{ started: boolean; detail: ProjectDetail }>(`/api/projects/${id}/start`, { method: 'POST' }),
  retryProject: (id: string, taskType?: string) =>
    requestJson<{ started: boolean; detail: ProjectDetail }>(`/api/projects/${id}/retry`, {
      method: 'POST',
      body: JSON.stringify({ taskType }),
    }),
  cancelProject: (id: string) =>
    requestJson<{ detail: ProjectDetail }>(`/api/projects/${id}/cancel`, { method: 'POST' }),
  refreshProject: (id: string) =>
    requestJson<{ active: boolean; detail: ProjectDetail }>(`/api/projects/${id}/refresh`, { method: 'POST' }),
  resetProject: (id: string) =>
    requestJson<ProjectDetail>(`/api/projects/${id}/reset`, { method: 'POST' }),

  // Transcripts & Sync
  addSegment: (projectId: string, body: { start_time: number; end_time: number; original_text: string; translated_text: string; speaker_id: string }) =>
    requestJson<TranscriptSegment>(`/api/projects/${projectId}/transcripts`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSegment: (projectId: string, segmentId: string, patch: Record<string, unknown>) =>
    requestJson<TranscriptSegment>(`/api/projects/${projectId}/transcripts/${segmentId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteSegment: (projectId: string, segmentId: string) =>
    requestJson<{ ok: boolean }>(`/api/projects/${projectId}/transcripts/${segmentId}`, { method: 'DELETE' }),
  regenerateSegment: (projectId: string, segmentId: string, overrides?: { voiceId?: string; emotion?: string; speed?: number }) =>
    requestJson<TranscriptSegment>(`/api/projects/${projectId}/transcripts/${segmentId}/regenerate`, {
      method: 'POST',
      body: JSON.stringify(overrides || {}),
    }),
  syncAudio: (projectId: string) =>
    requestJson<{ ok: boolean; waveform_translated: number[] }>(`/api/projects/${projectId}/sync`, { method: 'POST' }),

  // Voices preview (returns Object URL)
  async previewVoice(input: { text: string; voiceId: string; languageCode: string; emotion?: string }): Promise<string> {
    const res = await fetch('/api/voices/preview', {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      let msg = `Preview failed (${res.status})`;
      try {
        const d = await res.json();
        if (d?.error) msg = d.error;
      } catch {
        // Ignore parse error
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  // Exports
  listExports: () => requestJson<{ exports: ExportRecord[] }>('/api/exports'),
  createExport: (projectId: string, body: { format: ExportFormat; codec: VideoCodec; quality: QualityPreset; includeOriginalTrack: boolean }) =>
    requestJson<ExportRecord>(`/api/projects/${projectId}/export`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  retryExport: (exportId: string) =>
    requestJson<ExportRecord>(`/api/exports/${exportId}/retry`, { method: 'POST' }),
  cancelExport: (exportId: string) =>
    requestJson<ExportRecord>(`/api/exports/${exportId}/cancel`, { method: 'POST' }),

  // Upload with real XHR progress + cancellation
  uploadProject(
    params: {
      file: File;
      projectName: string;
      sourceLanguage: string;
      targetLanguage: string;
      voiceId: string;
      voiceSpeed: number;
      voiceEmotion: string;
      autoStart: boolean;
    },
    onProgress: (loaded: number, total: number, pct: number) => void,
  ): { promise: Promise<ProjectDetail>; abort: () => void } {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('file', params.file);
    form.append('projectName', params.projectName);
    form.append('sourceLanguage', params.sourceLanguage);
    form.append('targetLanguage', params.targetLanguage);
    form.append('voiceId', params.voiceId);
    form.append('voiceSpeed', String(params.voiceSpeed));
    form.append('voiceEmotion', params.voiceEmotion);
    form.append('autoStart', String(params.autoStart));

    const promise = new Promise<ProjectDetail>((resolve, reject) => {
      xhr.open('POST', '/api/projects/upload', true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'VocaDubStudio');
      if (inMemoryAuthToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${inMemoryAuthToken}`);
      }

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          const pct = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
          onProgress(evt.loaded, evt.total, pct);
        }
      };

      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed as ProjectDetail);
          } else {
            reject(new Error(parsed?.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network interruption during upload. Please retry.'));
      xhr.onabort = () => reject(new Error('Upload cancelled'));
      xhr.send(form);
    });

    return { promise, abort: () => xhr.abort() };
  },
};
