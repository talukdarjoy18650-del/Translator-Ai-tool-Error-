import crypto from 'crypto';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_ROOT, ensureDataDirs } from './storage.ts';
import type {
  ExportFormat,
  ExportRecord,
  MediaMetadata,
  MediaType,
  ProjectRecord,
  ProjectStatus,
  QualityPreset,
  TaskRecord,
  TaskStatus,
  TaskType,
  TranscriptSegment,
  UserProfile,
  UserSettings,
} from '../src/shared/types.ts';
import { getPipelineStepsForMedia } from '../src/shared/pipeline.ts';

ensureDataDirs();

const DB_PATH = path.join(DATA_ROOT, 'vocadub.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec(`PRAGMA journal_mode = WAL;`);
db.exec(`PRAGMA foreign_keys = ON;`);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    is_guest INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    user_id TEXT PRIMARY KEY,
    default_source_language TEXT NOT NULL DEFAULT 'auto',
    default_target_language TEXT NOT NULL DEFAULT 'hi',
    default_voice_id TEXT NOT NULL DEFAULT 'Kore',
    default_voice_speed REAL NOT NULL DEFAULT 1.0,
    default_voice_emotion TEXT NOT NULL DEFAULT 'Clear and natural',
    default_export_format TEXT NOT NULL DEFAULT 'mp4',
    default_video_quality TEXT NOT NULL DEFAULT 'high',
    default_audio_quality TEXT NOT NULL DEFAULT 'high',
    auto_save INTEGER NOT NULL DEFAULT 1,
    theme TEXT NOT NULL DEFAULT 'dark',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    job_id TEXT NOT NULL,
    project_name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    original_file_path TEXT NOT NULL,
    original_file_size INTEGER NOT NULL DEFAULT 0,
    original_format TEXT NOT NULL DEFAULT '',
    duration REAL NOT NULL DEFAULT 0,
    source_language TEXT NOT NULL DEFAULT 'auto',
    detected_language TEXT,
    target_language TEXT NOT NULL DEFAULT 'hi',
    default_voice_id TEXT NOT NULL DEFAULT 'Kore',
    voice_speed REAL NOT NULL DEFAULT 1.0,
    voice_stability REAL NOT NULL DEFAULT 0.72,
    voice_similarity REAL NOT NULL DEFAULT 0.8,
    voice_emotion TEXT NOT NULL DEFAULT 'Clear and natural',
    speaker_voices_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    progress INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    media_meta_json TEXT,
    waveform_original_json TEXT NOT NULL DEFAULT '[]',
    waveform_translated_json TEXT NOT NULL DEFAULT '[]',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    job_id TEXT NOT NULL,
    task_order INTEGER NOT NULL,
    task_type TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting',
    progress INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    error_message TEXT,
    started_at TEXT,
    completed_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS transcripts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    segment_index INTEGER NOT NULL,
    original_text TEXT NOT NULL,
    translated_text TEXT NOT NULL DEFAULT '',
    start_time REAL NOT NULL,
    end_time REAL NOT NULL,
    speaker_id TEXT NOT NULL DEFAULT 'Speaker 1',
    voice_id TEXT,
    emotion TEXT,
    speed REAL,
    audio_status TEXT NOT NULL DEFAULT 'pending',
    audio_file_path TEXT,
    audio_duration REAL,
    audio_waveform_json TEXT NOT NULL DEFAULT '[]',
    content_hash TEXT,
    error_message TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audio_segments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    transcript_id TEXT NOT NULL,
    audio_file TEXT NOT NULL,
    voice_id TEXT NOT NULL,
    content_hash TEXT,
    duration REAL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (transcript_id) REFERENCES transcripts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS exports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    output_file_path TEXT NOT NULL,
    output_filename TEXT NOT NULL,
    output_format TEXT NOT NULL,
    codec TEXT,
    quality TEXT NOT NULL DEFAULT 'high',
    include_original_track INTEGER NOT NULL DEFAULT 0,
    file_size INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    progress INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, task_order);
  CREATE INDEX IF NOT EXISTS idx_transcripts_project ON transcripts(project_id, segment_index);
  CREATE INDEX IF NOT EXISTS idx_exports_project ON exports(project_id, created_at);
`);

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

// Recover orphaned in-flight tasks on server startup so Refresh/Retry recovers cleanly
export function recoverOrphanedTasksOnBoot(): number {
  const stmt = db.prepare(`
    UPDATE tasks
    SET status = 'failed',
        error_message = 'Processing was interrupted by a server restart. Click Retry to resume from this checkpoint.'
    WHERE status IN ('processing', 'uploading')
  `);
  const result = stmt.run();
  db.prepare(`
    UPDATE projects
    SET status = 'failed',
        error_message = 'Processing was interrupted by a server restart. Click Refresh or Retry to continue.'
    WHERE status = 'processing'
  `).run();
  return Number(result.changes || 0);
}

// --- Users & Sessions ---

export function createUser(input: {
  email: string;
  displayName: string;
  password: string;
  isGuest?: boolean;
}): UserProfile {
  const id = `usr_${crypto.randomUUID()}`;
  const { hash, salt } = hashPassword(input.password);
  const createdAt = nowIso();
  db.prepare(`
    INSERT INTO users (id, email, display_name, password_hash, password_salt, is_guest, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.email.toLowerCase().trim(), input.displayName.trim(), hash, salt, input.isGuest ? 1 : 0, createdAt);

  db.prepare(`
    INSERT OR IGNORE INTO settings (user_id) VALUES (?)
  `).run(id);

  return {
    id,
    email: input.email.toLowerCase().trim(),
    display_name: input.displayName.trim(),
    is_guest: Boolean(input.isGuest),
    created_at: createdAt,
  };
}

export function getUserByEmail(email: string): (UserProfile & { password_hash: string; password_salt: string }) | null {
  const row = db
    .prepare(`SELECT id, email, display_name, password_hash, password_salt, is_guest, created_at FROM users WHERE email = ?`)
    .get(email.toLowerCase().trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    display_name: String(row.display_name),
    password_hash: String(row.password_hash),
    password_salt: String(row.password_salt),
    is_guest: Boolean(row.is_guest),
    created_at: String(row.created_at),
  };
}

export function getUserById(userId: string): UserProfile | null {
  const row = db
    .prepare(`SELECT id, email, display_name, is_guest, created_at FROM users WHERE id = ?`)
    .get(userId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    display_name: String(row.display_name),
    is_guest: Boolean(row.is_guest),
    created_at: String(row.created_at),
  };
}

export function getOrCreateDefaultWorkspaceUser(): UserProfile {
  const email = 'workspace@vocadub.local';
  const existing = getUserByEmail(email);
  if (existing) {
    return {
      id: existing.id,
      email: existing.email,
      display_name: existing.display_name,
      is_guest: existing.is_guest,
      created_at: existing.created_at,
    };
  }
  return createUser({
    email,
    displayName: 'Studio Workspace',
    password: crypto.randomBytes(24).toString('hex'),
    isGuest: true,
  });
}

export function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 1000 * 60 * 60 * 24 * 30);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hashToken(token), userId, createdAt.toISOString(), expiresAt.toISOString());
  return token;
}

export function getUserBySessionToken(token: string | undefined | null): UserProfile | null {
  if (!token) return null;
  const row = db
    .prepare(`
      SELECT u.id, u.email, u.display_name, u.is_guest, u.created_at, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(hashToken(token)) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (Date.parse(String(row.expires_at)) < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashToken(token));
    return null;
  }
  return {
    id: String(row.id),
    email: String(row.email),
    display_name: String(row.display_name),
    is_guest: Boolean(row.is_guest),
    created_at: String(row.created_at),
  };
}

export function deleteSession(token: string): void {
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashToken(token));
}

// --- Settings ---

export function getUserSettings(userId: string): UserSettings {
  db.prepare(`INSERT OR IGNORE INTO settings (user_id) VALUES (?)`).run(userId);
  const row = db.prepare(`SELECT * FROM settings WHERE user_id = ?`).get(userId) as Record<string, unknown>;
  return {
    user_id: String(row.user_id),
    default_source_language: String(row.default_source_language),
    default_target_language: String(row.default_target_language),
    default_voice_id: String(row.default_voice_id),
    default_voice_speed: Number(row.default_voice_speed),
    default_voice_emotion: String(row.default_voice_emotion),
    default_export_format: String(row.default_export_format) as ExportFormat,
    default_video_quality: String(row.default_video_quality) as QualityPreset,
    default_audio_quality: String(row.default_audio_quality) as QualityPreset,
    auto_save: Boolean(row.auto_save),
    theme: row.theme === 'light' ? 'light' : 'dark',
  };
}

export function updateUserSettings(userId: string, patch: Partial<UserSettings>): UserSettings {
  const current = getUserSettings(userId);
  const next: UserSettings = {
    ...current,
    ...patch,
    user_id: userId,
    default_voice_speed: Math.max(0.75, Math.min(1.5, Number(patch.default_voice_speed ?? current.default_voice_speed) || 1.0)),
    theme: patch.theme === 'light' ? 'light' : patch.theme === 'dark' ? 'dark' : current.theme,
  };
  db.prepare(`
    UPDATE settings
    SET default_source_language = ?,
        default_target_language = ?,
        default_voice_id = ?,
        default_voice_speed = ?,
        default_voice_emotion = ?,
        default_export_format = ?,
        default_video_quality = ?,
        default_audio_quality = ?,
        auto_save = ?,
        theme = ?
    WHERE user_id = ?
  `).run(
    next.default_source_language,
    next.default_target_language,
    next.default_voice_id,
    next.default_voice_speed,
    next.default_voice_emotion,
    next.default_export_format,
    next.default_video_quality,
    next.default_audio_quality,
    next.auto_save ? 1 : 0,
    next.theme,
    userId,
  );
  return next;
}

// --- Mappers ---

function mapProject(row: Record<string, unknown>): ProjectRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    job_id: String(row.job_id),
    project_name: String(row.project_name),
    media_type: row.media_type === 'audio' ? 'audio' : 'video',
    original_filename: String(row.original_filename),
    original_file_path: String(row.original_file_path),
    original_file_size: Number(row.original_file_size || 0),
    original_format: String(row.original_format || ''),
    duration: Number(row.duration || 0),
    source_language: String(row.source_language || 'auto'),
    detected_language: row.detected_language ? String(row.detected_language) : null,
    target_language: String(row.target_language || 'hi'),
    default_voice_id: String(row.default_voice_id || 'Kore'),
    voice_speed: Number(row.voice_speed || 1.0),
    voice_stability: Number(row.voice_stability ?? 0.72),
    voice_similarity: Number(row.voice_similarity ?? 0.8),
    voice_emotion: String(row.voice_emotion || 'Clear and natural'),
    speaker_voices: safeJsonParse<Record<string, string>>(row.speaker_voices_json as string, {}),
    status: String(row.status) as ProjectStatus,
    progress: Number(row.progress || 0),
    error_message: row.error_message ? String(row.error_message) : null,
    media_meta: safeJsonParse<MediaMetadata | null>(row.media_meta_json as string, null),
    waveform_original: safeJsonParse<number[]>(row.waveform_original_json as string, []),
    waveform_translated: safeJsonParse<number[]>(row.waveform_translated_json as string, []),
    archived: Boolean(row.archived),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapTask(row: Record<string, unknown>): TaskRecord {
  return {
    id: String(row.id),
    project_id: String(row.project_id),
    job_id: String(row.job_id),
    task_order: Number(row.task_order),
    task_type: String(row.task_type) as TaskType,
    label: String(row.label),
    status: String(row.status) as TaskStatus,
    progress: Number(row.progress || 0),
    message: row.message ? String(row.message) : null,
    error_message: row.error_message ? String(row.error_message) : null,
    started_at: row.started_at ? String(row.started_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
    attempts: Number(row.attempts || 0),
  };
}

function mapTranscript(row: Record<string, unknown>): TranscriptSegment {
  return {
    id: String(row.id),
    project_id: String(row.project_id),
    segment_index: Number(row.segment_index),
    original_text: String(row.original_text || ''),
    translated_text: String(row.translated_text || ''),
    start_time: Number(row.start_time || 0),
    end_time: Number(row.end_time || 0),
    speaker_id: String(row.speaker_id || 'Speaker 1'),
    voice_id: row.voice_id ? String(row.voice_id) : null,
    emotion: row.emotion ? String(row.emotion) : null,
    speed: row.speed !== null && row.speed !== undefined ? Number(row.speed) : null,
    audio_status: String(row.audio_status || 'pending') as TranscriptSegment['audio_status'],
    audio_file_path: row.audio_file_path ? String(row.audio_file_path) : null,
    audio_duration: row.audio_duration !== null && row.audio_duration !== undefined ? Number(row.audio_duration) : null,
    audio_waveform: safeJsonParse<number[]>(row.audio_waveform_json as string, []),
    content_hash: row.content_hash ? String(row.content_hash) : null,
    error_message: row.error_message ? String(row.error_message) : null,
    updated_at: String(row.updated_at),
  };
}

function mapExport(row: Record<string, unknown>): ExportRecord {
  return {
    id: String(row.id),
    project_id: String(row.project_id),
    project_name: row.project_name ? String(row.project_name) : undefined,
    output_file_path: String(row.output_file_path || ''),
    output_filename: String(row.output_filename || ''),
    output_format: String(row.output_format || 'mp4') as ExportFormat,
    codec: row.codec ? String(row.codec) : null,
    quality: String(row.quality || 'high') as QualityPreset,
    include_original_track: Boolean(row.include_original_track),
    file_size: Number(row.file_size || 0),
    status: String(row.status || 'pending') as TaskStatus,
    progress: Number(row.progress || 0),
    error_message: row.error_message ? String(row.error_message) : null,
    created_at: String(row.created_at),
    completed_at: row.completed_at ? String(row.completed_at) : null,
  };
}

// --- Projects CRUD ---

export function createProjectWithTasks(input: {
  id?: string;
  userId: string;
  projectName: string;
  mediaType: MediaType;
  originalFilename: string;
  originalFilePath: string;
  originalFileSize: number;
  originalFormat: string;
  duration: number;
  sourceLanguage: string;
  targetLanguage: string;
  defaultVoiceId: string;
  voiceSpeed: number;
  voiceEmotion: string;
  mediaMeta: MediaMetadata | null;
}): { project: ProjectRecord; tasks: TaskRecord[] } {
  const id = input.id || `prj_${crypto.randomUUID()}`;
  const jobId = `job_${crypto.randomUUID()}`;
  const ts = nowIso();

  db.prepare(`
    INSERT INTO projects (
      id, user_id, job_id, project_name, media_type, original_filename, original_file_path,
      original_file_size, original_format, duration, source_language, target_language,
      default_voice_id, voice_speed, voice_emotion, status, progress, media_meta_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)
  `).run(
    id,
    input.userId,
    jobId,
    input.projectName,
    input.mediaType,
    input.originalFilename,
    input.originalFilePath,
    input.originalFileSize,
    input.originalFormat,
    input.duration,
    input.sourceLanguage,
    input.targetLanguage,
    input.defaultVoiceId,
    input.voiceSpeed,
    input.voiceEmotion,
    input.mediaMeta ? JSON.stringify(input.mediaMeta) : null,
    ts,
    ts,
  );

  const steps = getPipelineStepsForMedia(input.mediaType);
  const insertTask = db.prepare(`
    INSERT INTO tasks (id, project_id, job_id, task_order, task_type, label, status, progress, message, started_at, completed_at, attempts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const step of steps) {
    const isUpload = step.type === 'file_upload';
    insertTask.run(
      `tsk_${crypto.randomUUID()}`,
      id,
      jobId,
      step.order,
      step.type,
      step.label,
      isUpload ? 'completed' : 'waiting',
      isUpload ? 100 : 0,
      isUpload ? 'Uploaded and validated' : null,
      isUpload ? ts : null,
      isUpload ? ts : null,
      isUpload ? 1 : 0,
    );
  }

  return {
    project: getProjectById(id, input.userId)!,
    tasks: getTasksForProject(id),
  };
}

export function listProjectsForUser(userId: string): ProjectRecord[] {
  const rows = db
    .prepare(`SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC`)
    .all(userId) as Record<string, unknown>[];
  return rows.map(mapProject);
}

export function getProjectById(projectId: string, userId?: string): ProjectRecord | null {
  const row = userId
    ? (db.prepare(`SELECT * FROM projects WHERE id = ? AND user_id = ?`).get(projectId, userId) as Record<string, unknown> | undefined)
    : (db.prepare(`SELECT * FROM projects WHERE id = ?`).get(projectId) as Record<string, unknown> | undefined);
  return row ? mapProject(row) : null;
}

export function updateProject(projectId: string, patch: Partial<{
  project_name: string;
  source_language: string;
  detected_language: string | null;
  target_language: string;
  default_voice_id: string;
  voice_speed: number;
  voice_stability: number;
  voice_similarity: number;
  voice_emotion: string;
  speaker_voices: Record<string, string>;
  duration: number;
  status: ProjectStatus;
  progress: number;
  error_message: string | null;
  media_meta: MediaMetadata | null;
  waveform_original: number[];
  waveform_translated: number[];
  archived: boolean;
}>): ProjectRecord | null {
  const current = getProjectById(projectId);
  if (!current) return null;

  const ts = nowIso();
  db.prepare(`
    UPDATE projects
    SET project_name = ?,
        source_language = ?,
        detected_language = ?,
        target_language = ?,
        default_voice_id = ?,
        voice_speed = ?,
        voice_stability = ?,
        voice_similarity = ?,
        voice_emotion = ?,
        speaker_voices_json = ?,
        duration = ?,
        status = ?,
        progress = ?,
        error_message = ?,
        media_meta_json = ?,
        waveform_original_json = ?,
        waveform_translated_json = ?,
        archived = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    patch.project_name ?? current.project_name,
    patch.source_language ?? current.source_language,
    patch.detected_language !== undefined ? patch.detected_language : current.detected_language,
    patch.target_language ?? current.target_language,
    patch.default_voice_id ?? current.default_voice_id,
    patch.voice_speed ?? current.voice_speed,
    patch.voice_stability ?? current.voice_stability,
    patch.voice_similarity ?? current.voice_similarity,
    patch.voice_emotion ?? current.voice_emotion,
    JSON.stringify(patch.speaker_voices ?? current.speaker_voices),
    patch.duration ?? current.duration,
    patch.status ?? current.status,
    patch.progress ?? current.progress,
    patch.error_message !== undefined ? patch.error_message : current.error_message,
    JSON.stringify(patch.media_meta !== undefined ? patch.media_meta : current.media_meta),
    JSON.stringify(patch.waveform_original ?? current.waveform_original),
    JSON.stringify(patch.waveform_translated ?? current.waveform_translated),
    (patch.archived !== undefined ? patch.archived : current.archived) ? 1 : 0,
    ts,
    projectId,
  );
  return getProjectById(projectId);
}

export function deleteProjectRecord(projectId: string, userId: string): boolean {
  const result = db.prepare(`DELETE FROM projects WHERE id = ? AND user_id = ?`).run(projectId, userId);
  return Number(result.changes || 0) > 0;
}

// --- Tasks ---

export function getTasksForProject(projectId: string): TaskRecord[] {
  const rows = db
    .prepare(`SELECT * FROM tasks WHERE project_id = ? ORDER BY task_order ASC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapTask);
}

export function getTaskByType(projectId: string, taskType: TaskType): TaskRecord | null {
  const row = db
    .prepare(`SELECT * FROM tasks WHERE project_id = ? AND task_type = ?`)
    .get(projectId, taskType) as Record<string, unknown> | undefined;
  return row ? mapTask(row) : null;
}

export function updateTask(
  taskId: string,
  patch: Partial<{
    status: TaskStatus;
    progress: number;
    message: string | null;
    error_message: string | null;
    started_at: string | null;
    completed_at: string | null;
    attempts: number;
  }>,
): TaskRecord | null {
  const row = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(taskId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const current = mapTask(row);
  db.prepare(`
    UPDATE tasks
    SET status = ?,
        progress = ?,
        message = ?,
        error_message = ?,
        started_at = ?,
        completed_at = ?,
        attempts = ?
    WHERE id = ?
  `).run(
    patch.status ?? current.status,
    patch.progress !== undefined ? Math.max(0, Math.min(100, Math.round(patch.progress))) : current.progress,
    patch.message !== undefined ? patch.message : current.message,
    patch.error_message !== undefined ? patch.error_message : current.error_message,
    patch.started_at !== undefined ? patch.started_at : current.started_at,
    patch.completed_at !== undefined ? patch.completed_at : current.completed_at,
    patch.attempts !== undefined ? patch.attempts : current.attempts,
    taskId,
  );
  const updated = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(taskId) as Record<string, unknown>;
  return mapTask(updated);
}

export function resetProjectTasks(projectId: string, keepUploadCompleted = true): void {
  const ts = nowIso();
  const tasks = getTasksForProject(projectId);
  for (const task of tasks) {
    if (keepUploadCompleted && task.task_type === 'file_upload') {
      updateTask(task.id, {
        status: 'completed',
        progress: 100,
        message: 'Uploaded and validated',
        error_message: null,
        completed_at: task.completed_at || ts,
      });
    } else {
      updateTask(task.id, {
        status: 'waiting',
        progress: 0,
        message: null,
        error_message: null,
        started_at: null,
        completed_at: null,
      });
    }
  }
}

// --- Transcripts ---

export function getTranscriptsForProject(projectId: string): TranscriptSegment[] {
  const rows = db
    .prepare(`SELECT * FROM transcripts WHERE project_id = ? ORDER BY segment_index ASC, start_time ASC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapTranscript);
}

export function getTranscriptById(segmentId: string, projectId: string): TranscriptSegment | null {
  const row = db
    .prepare(`SELECT * FROM transcripts WHERE id = ? AND project_id = ?`)
    .get(segmentId, projectId) as Record<string, unknown> | undefined;
  return row ? mapTranscript(row) : null;
}

export function replaceTranscripts(
  projectId: string,
  segments: Array<{
    original_text: string;
    translated_text?: string;
    start_time: number;
    end_time: number;
    speaker_id?: string;
  }>,
): TranscriptSegment[] {
  const ts = nowIso();
  db.prepare(`DELETE FROM transcripts WHERE project_id = ?`).run(projectId);
  const insert = db.prepare(`
    INSERT INTO transcripts (
      id, project_id, segment_index, original_text, translated_text, start_time, end_time,
      speaker_id, audio_status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `);
  segments.forEach((seg, idx) => {
    insert.run(
      `seg_${crypto.randomUUID()}`,
      projectId,
      idx,
      seg.original_text.trim(),
      (seg.translated_text || '').trim(),
      seg.start_time,
      seg.end_time,
      seg.speaker_id || 'Speaker 1',
      ts,
    );
  });
  return getTranscriptsForProject(projectId);
}

export function addTranscriptSegment(
  projectId: string,
  seg: {
    original_text: string;
    translated_text: string;
    start_time: number;
    end_time: number;
    speaker_id: string;
  },
): TranscriptSegment {
  const existing = getTranscriptsForProject(projectId);
  const id = `seg_${crypto.randomUUID()}`;
  const ts = nowIso();
  db.prepare(`
    INSERT INTO transcripts (
      id, project_id, segment_index, original_text, translated_text, start_time, end_time,
      speaker_id, audio_status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(id, projectId, existing.length, seg.original_text, seg.translated_text, seg.start_time, seg.end_time, seg.speaker_id, ts);
  return getTranscriptById(id, projectId)!;
}

export function updateTranscriptSegment(
  segmentId: string,
  projectId: string,
  patch: Partial<{
    original_text: string;
    translated_text: string;
    start_time: number;
    end_time: number;
    speaker_id: string;
    voice_id: string | null;
    emotion: string | null;
    speed: number | null;
    audio_status: TranscriptSegment['audio_status'];
    audio_file_path: string | null;
    audio_duration: number | null;
    audio_waveform: number[];
    content_hash: string | null;
    error_message: string | null;
  }>,
): TranscriptSegment | null {
  const current = getTranscriptById(segmentId, projectId);
  if (!current) return null;
  const ts = nowIso();
  db.prepare(`
    UPDATE transcripts
    SET original_text = ?,
        translated_text = ?,
        start_time = ?,
        end_time = ?,
        speaker_id = ?,
        voice_id = ?,
        emotion = ?,
        speed = ?,
        audio_status = ?,
        audio_file_path = ?,
        audio_duration = ?,
        audio_waveform_json = ?,
        content_hash = ?,
        error_message = ?,
        updated_at = ?
    WHERE id = ? AND project_id = ?
  `).run(
    patch.original_text !== undefined ? patch.original_text : current.original_text,
    patch.translated_text !== undefined ? patch.translated_text : current.translated_text,
    patch.start_time !== undefined ? patch.start_time : current.start_time,
    patch.end_time !== undefined ? patch.end_time : current.end_time,
    patch.speaker_id !== undefined ? patch.speaker_id : current.speaker_id,
    patch.voice_id !== undefined ? patch.voice_id : current.voice_id,
    patch.emotion !== undefined ? patch.emotion : current.emotion,
    patch.speed !== undefined ? patch.speed : current.speed,
    patch.audio_status !== undefined ? patch.audio_status : current.audio_status,
    patch.audio_file_path !== undefined ? patch.audio_file_path : current.audio_file_path,
    patch.audio_duration !== undefined ? patch.audio_duration : current.audio_duration,
    JSON.stringify(patch.audio_waveform !== undefined ? patch.audio_waveform : current.audio_waveform),
    patch.content_hash !== undefined ? patch.content_hash : current.content_hash,
    patch.error_message !== undefined ? patch.error_message : current.error_message,
    ts,
    segmentId,
    projectId,
  );
  return getTranscriptById(segmentId, projectId);
}

export function deleteTranscriptSegment(segmentId: string, projectId: string): boolean {
  const result = db.prepare(`DELETE FROM transcripts WHERE id = ? AND project_id = ?`).run(segmentId, projectId);
  return Number(result.changes || 0) > 0;
}

export function clearTranscriptsForProject(projectId: string): void {
  db.prepare(`DELETE FROM audio_segments WHERE project_id = ?`).run(projectId);
  db.prepare(`DELETE FROM transcripts WHERE project_id = ?`).run(projectId);
}

export function recordAudioSegment(input: {
  projectId: string;
  transcriptId: string;
  audioFile: string;
  voiceId: string;
  contentHash: string;
  duration: number;
  status: string;
}): void {
  db.prepare(`
    INSERT INTO audio_segments (id, project_id, transcript_id, audio_file, voice_id, content_hash, duration, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `aseg_${crypto.randomUUID()}`,
    input.projectId,
    input.transcriptId,
    input.audioFile,
    input.voiceId,
    input.contentHash,
    input.duration,
    input.status,
    nowIso(),
  );
}

// --- Exports ---

export function createExportRecord(input: {
  projectId: string;
  outputFilePath: string;
  outputFilename: string;
  outputFormat: ExportFormat;
  codec: string | null;
  quality: QualityPreset;
  includeOriginalTrack: boolean;
}): ExportRecord {
  const id = `exp_${crypto.randomUUID()}`;
  const ts = nowIso();
  db.prepare(`
    INSERT INTO exports (
      id, project_id, output_file_path, output_filename, output_format, codec, quality,
      include_original_track, file_size, status, progress, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'processing', 5, ?)
  `).run(
    id,
    input.projectId,
    input.outputFilePath,
    input.outputFilename,
    input.outputFormat,
    input.codec,
    input.quality,
    input.includeOriginalTrack ? 1 : 0,
    ts,
  );
  return getExportById(id)!;
}

export function getExportById(exportId: string): ExportRecord | null {
  const row = db
    .prepare(`
      SELECT e.*, p.project_name
      FROM exports e
      JOIN projects p ON p.id = e.project_id
      WHERE e.id = ?
    `)
    .get(exportId) as Record<string, unknown> | undefined;
  return row ? mapExport(row) : null;
}

export function getExportsForProject(projectId: string): ExportRecord[] {
  const rows = db
    .prepare(`SELECT e.*, p.project_name FROM exports e JOIN projects p ON p.id = e.project_id WHERE e.project_id = ? ORDER BY e.created_at DESC`)
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapExport);
}

export function getExportsForUser(userId: string): ExportRecord[] {
  const rows = db
    .prepare(`
      SELECT e.*, p.project_name
      FROM exports e
      JOIN projects p ON p.id = e.project_id
      WHERE p.user_id = ?
      ORDER BY e.created_at DESC
    `)
    .all(userId) as Record<string, unknown>[];
  return rows.map(mapExport);
}

export function updateExportRecord(
  exportId: string,
  patch: Partial<{
    status: TaskStatus;
    progress: number;
    file_size: number;
    error_message: string | null;
    completed_at: string | null;
  }>,
): ExportRecord | null {
  const current = getExportById(exportId);
  if (!current) return null;
  db.prepare(`
    UPDATE exports
    SET status = ?,
        progress = ?,
        file_size = ?,
        error_message = ?,
        completed_at = ?
    WHERE id = ?
  `).run(
    patch.status ?? current.status,
    patch.progress !== undefined ? Math.max(0, Math.min(100, Math.round(patch.progress))) : current.progress,
    patch.file_size !== undefined ? patch.file_size : current.file_size,
    patch.error_message !== undefined ? patch.error_message : current.error_message,
    patch.completed_at !== undefined ? patch.completed_at : current.completed_at,
    exportId,
  );
  return getExportById(exportId);
}
