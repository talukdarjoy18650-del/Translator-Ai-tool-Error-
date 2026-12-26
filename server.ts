import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { MAX_UPLOAD_BYTES, SUPPORTED_LANGUAGES, VOICE_LIBRARY } from './src/shared/config.ts';
import {
  computeTaskStats,
  detectMediaTypeFromFilename,
  getFileExtension,
} from './src/shared/pipeline.ts';
import { buildSegmentCacheKey, clampSegmentTimes } from './src/shared/mediaMath.ts';
import type {
  ExportFormat,
  ProjectDetail,
  QualityPreset,
  UserProfile,
  VideoCodec,
} from './src/shared/types.ts';
import {
  addTranscriptSegment,
  clearTranscriptsForProject,
  createProjectWithTasks,
  createSession,
  createUser,
  deleteProjectRecord,
  deleteSession,
  deleteTranscriptSegment,
  getExportById,
  getExportsForProject,
  getExportsForUser,
  getOrCreateDefaultWorkspaceUser,
  getProjectById,
  getTasksForProject,
  getTranscriptById,
  getTranscriptsForProject,
  getUserByEmail,
  getUserBySessionToken,
  getUserSettings,
  listProjectsForUser,
  recoverOrphanedTasksOnBoot,
  resetProjectTasks,
  updateExportRecord,
  updateProject,
  updateTask,
  updateTranscriptSegment,
  updateUserSettings,
  verifyPassword,
} from './server/db.ts';
import {
  ensureDataDirs,
  ensureProjectDirs,
  getFileSizeSafe,
  isPathInsideDataRoot,
  removeDirSafe,
  removeFileSafe,
  resolveSafePath,
  sanitizeFilename,
  sanitizeId,
  UPLOADS_DIR,
  PROJECTS_DIR,
  EXPORTS_DIR,
} from './server/storage.ts';
import {
  checkMediaTools,
  generateSampleMediaVideo,
  probeMediaFile,
} from './server/media.ts';
import {
  generateSpeechWav,
  isGeminiConfigured,
  SPEECH_MODEL,
  TRANSLATION_MODEL,
  TTS_MODEL,
} from './server/ai.ts';
import {
  isProjectActive,
  pipelineEvents,
  requestCancelProject,
  resyncProjectAudio,
  runProjectExport,
  startProjectPipeline,
  synthesizeSingleSegment,
} from './server/queue.ts';

ensureDataDirs();
const recoveredCount = recoverOrphanedTasksOnBoot();
if (recoveredCount > 0) {
  console.log(`Recovered ${recoveredCount} interrupted task(s) from previous session.`);
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

// Attach user helper
interface AuthedRequest extends Request {
  user?: UserProfile;
  sessionToken?: string;
}

const COOKIE_NAME = 'vocadub_sid';

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = isHttps
    ? `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=2592000`
    : `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
  res.setHeader('Set-Cookie', attrs);
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = isHttps
    ? `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0`
    : `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  res.setHeader('Set-Cookie', attrs);
}

function resolveUserMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token: string | null = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token) {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies[COOKIE_NAME] || null;
  }

  let user = getUserBySessionToken(token);
  if (user) {
    req.user = user;
    req.sessionToken = token || undefined;
    next();
    return;
  }

  // Auto-provision seamless workspace session for first-time preview visitors
  user = getOrCreateDefaultWorkspaceUser();
  const newToken = createSession(user.id);
  setSessionCookie(req, res, newToken);
  req.user = user;
  req.sessionToken = newToken;
  next();
}

app.use('/api', resolveUserMiddleware);

// Multer storage for large uploads (500MB max)
const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const safeName = sanitizeFilename(file.originalname);
    cb(null, `${crypto.randomUUID()}_${safeName}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const detected = detectMediaTypeFromFilename(file.originalname);
    if (!detected) {
      cb(new Error('Unsupported file format. Supported video: MP4, MKV, MOV, WEBM, AVI. Audio: MP3, WAV, M4A, AAC, FLAC, OGG.'));
      return;
    }
    cb(null, true);
  },
});

function streamMediaWithRange(req: Request, res: Response, filePath: string, contentType: string): void {
  if (!isPathInsideDataRoot(filePath) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Media file not found' });
    return;
  }
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(fileSize - 1, Number(match[2])) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.setHeader('Content-Length', String(fileSize));
    fs.createReadStream(filePath).pipe(res);
  }
}

function getMimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'mp4':
    case 'm4v':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    case 'mkv':
      return 'video/x-matroska';
    case 'avi':
      return 'video/x-msvideo';
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
    case 'aac':
      return 'audio/mp4';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    default:
      return 'application/octet-stream';
  }
}

function buildProjectDetail(projectId: string, userId: string): ProjectDetail | null {
  const project = getProjectById(projectId, userId);
  if (!project) return null;
  const tasks = getTasksForProject(projectId);
  const transcripts = getTranscriptsForProject(projectId);
  const exports = getExportsForProject(projectId);
  return {
    project,
    tasks,
    transcripts,
    exports,
    stats: computeTaskStats(tasks),
  };
}

// --- Auth Routes ---

app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
  res.json({
    user: req.user,
    token: req.sessionToken,
    settings: getUserSettings(req.user!.id),
  });
});

app.post('/api/auth/register', (req: AuthedRequest, res: Response) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || '').trim() || email.split('@')[0];

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (getUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const user = createUser({ email, displayName, password, isGuest: false });
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    res.status(201).json({ user, token, settings: getUserSettings(user.id) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
  }
});

app.post('/api/auth/login', (req: AuthedRequest, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const found = getUserByEmail(email);
  if (!found || !verifyPassword(password, found.password_hash, found.password_salt)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = createSession(found.id);
  setSessionCookie(req, res, token);
  res.json({
    user: {
      id: found.id,
      email: found.email,
      display_name: found.display_name,
      is_guest: found.is_guest,
      created_at: found.created_at,
    },
    token,
    settings: getUserSettings(found.id),
  });
});

app.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
  if (req.sessionToken) {
    deleteSession(req.sessionToken);
  }
  clearSessionCookie(req, res);
  const workspace = getOrCreateDefaultWorkspaceUser();
  const token = createSession(workspace.id);
  setSessionCookie(req, res, token);
  res.json({ user: workspace, token, settings: getUserSettings(workspace.id) });
});

// --- Dashboard & Config ---

app.get('/api/config', async (_req: Request, res: Response) => {
  const tools = await checkMediaTools();
  res.json({
    languages: SUPPORTED_LANGUAGES,
    voices: VOICE_LIBRARY,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    serviceStatus: {
      ...tools,
      geminiConfigured: isGeminiConfigured(),
      speechModel: SPEECH_MODEL,
      translationModel: TRANSLATION_MODEL,
      ttsModel: TTS_MODEL,
    },
  });
});

app.get('/api/dashboard', async (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const all = listProjectsForUser(userId);
  const exportsList = getExportsForUser(userId);
  const tools = await checkMediaTools();

  const nonArchived = all.filter((p) => !p.archived);
  res.json({
    stats: {
      totalProjects: nonArchived.length,
      activeJobs: nonArchived.filter((p) => p.status === 'processing').length,
      completedProjects: nonArchived.filter((p) => p.status === 'completed').length,
      failedProjects: nonArchived.filter((p) => p.status === 'failed').length,
      archivedProjects: all.filter((p) => p.archived).length,
      totalExports: exportsList.filter((e) => e.status === 'completed').length,
    },
    recentProjects: nonArchived.slice(0, 6),
    activeProjects: nonArchived.filter((p) => p.status === 'processing'),
    serviceStatus: {
      ...tools,
      geminiConfigured: isGeminiConfigured(),
      speechModel: SPEECH_MODEL,
      translationModel: TRANSLATION_MODEL,
      ttsModel: TTS_MODEL,
    },
  });
});

// --- Settings ---

app.get('/api/settings', (req: AuthedRequest, res: Response) => {
  res.json(getUserSettings(req.user!.id));
});

app.patch('/api/settings', (req: AuthedRequest, res: Response) => {
  const updated = updateUserSettings(req.user!.id, req.body || {});
  res.json(updated);
});

// --- Voices Preview ---

app.post('/api/voices/preview', async (req: AuthedRequest, res: Response) => {
  try {
    const text = String(req.body?.text || '').trim();
    const voiceId = String(req.body?.voiceId || 'Kore').trim();
    const languageCode = String(req.body?.languageCode || 'en').trim();
    const emotion = String(req.body?.emotion || 'Clear and natural').trim();

    if (!text) {
      res.status(400).json({ error: 'Please enter sample text to preview the voice.' });
      return;
    }
    if (text.length > 500) {
      res.status(400).json({ error: 'Preview text must be 500 characters or fewer.' });
      return;
    }

    const wavBuffer = await generateSpeechWav({ text, languageCode, voiceId, emotion });
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', String(wavBuffer.byteLength));
    res.setHeader('Cache-Control', 'no-store');
    res.send(wavBuffer);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Voice preview failed.' });
  }
});

// --- Projects CRUD & Upload ---

app.get('/api/projects', (req: AuthedRequest, res: Response) => {
  const list = listProjectsForUser(req.user!.id);
  res.json({ projects: list });
});

app.post('/api/projects/upload', (req: AuthedRequest, res: Response) => {
  upload.single('file')(req, res, async (err: unknown) => {
    if (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      res.status(400).json({ error: msg });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No media file was provided.' });
      return;
    }

    try {
      const mediaType = detectMediaTypeFromFilename(file.originalname);
      if (!mediaType) {
        removeFileSafe(file.path);
        res.status(400).json({ error: 'Unsupported media file format.' });
        return;
      }

      // Real FFprobe validation & corruption detection!
      const meta = await probeMediaFile(file.path);
      if (!meta.hasAudio) {
        removeFileSafe(file.path);
        res.status(400).json({
          error: 'This file does not contain an audio stream to translate or transcribe.',
        });
        return;
      }

      const projectId = `prj_${crypto.randomUUID()}`;
      const dirs = ensureProjectDirs(projectId);
      const ext = getFileExtension(file.originalname);
      const storedPath = resolveSafePath(dirs.root, `source.${ext || (mediaType === 'video' ? 'mp4' : 'mp3')}`);
      fs.renameSync(file.path, storedPath);

      const settings = getUserSettings(req.user!.id);
      const projectName =
        String(req.body?.projectName || '').trim() ||
        path.basename(file.originalname, path.extname(file.originalname)).slice(0, 80) ||
        'Untitled Project';

      const sourceLanguage = String(req.body?.sourceLanguage || settings.default_source_language || 'auto');
      const targetLanguage = String(req.body?.targetLanguage || settings.default_target_language || 'hi');
      const voiceId = String(req.body?.voiceId || settings.default_voice_id || 'Kore');
      const voiceSpeed = Math.max(0.75, Math.min(1.5, Number(req.body?.voiceSpeed || settings.default_voice_speed) || 1.0));
      const voiceEmotion = String(req.body?.voiceEmotion || settings.default_voice_emotion || 'Clear and natural');
      const autoStart = req.body?.autoStart !== 'false' && req.body?.autoStart !== false;

      const { project, tasks } = createProjectWithTasks({
        id: projectId,
        userId: req.user!.id,
        projectName,
        mediaType,
        originalFilename: file.originalname,
        originalFilePath: storedPath,
        originalFileSize: getFileSizeSafe(storedPath),
        originalFormat: ext.toUpperCase(),
        duration: meta.duration,
        sourceLanguage,
        targetLanguage,
        defaultVoiceId: voiceId,
        voiceSpeed,
        voiceEmotion,
        mediaMeta: meta,
      });

      if (autoStart) {
        startProjectPipeline(project.id);
      }

      res.status(201).json(buildProjectDetail(project.id, req.user!.id) || { project, tasks, transcripts: [], exports: [], stats: computeTaskStats(tasks) });
    } catch (probeErr) {
      removeFileSafe(file.path);
      res.status(400).json({
        error: probeErr instanceof Error ? probeErr.message : 'File validation failed.',
      });
    }
  });
});

// Create a real sample media project (uses Gemini TTS + FFmpeg to create a genuine .mp4 so users can try the full pipeline in one click)
app.post('/api/projects/sample', async (req: AuthedRequest, res: Response) => {
  try {
    const projectId = `prj_${crypto.randomUUID()}`;
    const dirs = ensureProjectDirs(projectId);
    const sampleWav = resolveSafePath(dirs.temp, 'sample_speech.wav');
    const sourceMp4 = resolveSafePath(dirs.root, 'source.mp4');

    const sampleLine =
      String(req.body?.sampleText || '').trim() ||
      'Hello everyone, welcome to VocaDub Studio. In this short clip, we will demonstrate real speech recognition, natural Hindi and Bengali translation, and studio voice synchronization.';

    const wavBuf = await generateSpeechWav({
      text: sampleLine,
      languageCode: 'en',
      voiceId: 'Kore',
      emotion: 'Warm and welcoming presenter',
    });
    fs.writeFileSync(sampleWav, wavBuf);
    await generateSampleMediaVideo(sourceMp4, sampleWav);
    removeFileSafe(sampleWav);

    const meta = await probeMediaFile(sourceMp4);
    const settings = getUserSettings(req.user!.id);
    const targetLanguage = String(req.body?.targetLanguage || settings.default_target_language || 'hi');
    const voiceId = String(req.body?.voiceId || settings.default_voice_id || 'Kore');

    const { project } = createProjectWithTasks({
      id: projectId,
      userId: req.user!.id,
      projectName: 'Welcome Studio Demo',
      mediaType: 'video',
      originalFilename: 'welcome_studio_demo.mp4',
      originalFilePath: sourceMp4,
      originalFileSize: getFileSizeSafe(sourceMp4),
      originalFormat: 'MP4',
      duration: meta.duration,
      sourceLanguage: 'en',
      targetLanguage,
      defaultVoiceId: voiceId,
      voiceSpeed: settings.default_voice_speed,
      voiceEmotion: settings.default_voice_emotion,
      mediaMeta: meta,
    });

    startProjectPipeline(project.id);
    res.status(201).json(buildProjectDetail(project.id, req.user!.id));
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Could not create sample project.',
    });
  }
});

app.get('/api/projects/:id', (req: AuthedRequest, res: Response) => {
  const detail = buildProjectDetail(req.params.id, req.user!.id);
  if (!detail) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json(detail);
});

app.patch('/api/projects/:id', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const patch: Parameters<typeof updateProject>[1] = {};
  if (typeof req.body?.project_name === 'string' && req.body.project_name.trim()) {
    patch.project_name = req.body.project_name.trim().slice(0, 120);
  }
  if (typeof req.body?.source_language === 'string') patch.source_language = req.body.source_language;
  if (typeof req.body?.target_language === 'string') patch.target_language = req.body.target_language;
  if (typeof req.body?.default_voice_id === 'string') patch.default_voice_id = req.body.default_voice_id;
  if (req.body?.voice_speed !== undefined) patch.voice_speed = Math.max(0.75, Math.min(1.5, Number(req.body.voice_speed) || 1.0));
  if (req.body?.voice_stability !== undefined) patch.voice_stability = Math.max(0, Math.min(1, Number(req.body.voice_stability)));
  if (req.body?.voice_similarity !== undefined) patch.voice_similarity = Math.max(0, Math.min(1, Number(req.body.voice_similarity)));
  if (typeof req.body?.voice_emotion === 'string') patch.voice_emotion = req.body.voice_emotion;
  if (req.body?.speaker_voices && typeof req.body.speaker_voices === 'object') {
    patch.speaker_voices = req.body.speaker_voices as Record<string, string>;
  }
  if (typeof req.body?.archived === 'boolean') patch.archived = req.body.archived;

  updateProject(proj.id, patch);
  res.json(buildProjectDetail(proj.id, req.user!.id));
});

app.post('/api/projects/:id/duplicate', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const newId = `prj_${crypto.randomUUID()}`;
  const dirs = ensureProjectDirs(newId);
  const ext = getFileExtension(proj.original_file_path) || (proj.media_type === 'video' ? 'mp4' : 'mp3');
  const destSource = resolveSafePath(dirs.root, `source.${ext}`);
  if (fs.existsSync(proj.original_file_path)) {
    fs.copyFileSync(proj.original_file_path, destSource);
  }
  createProjectWithTasks({
    id: newId,
    userId: req.user!.id,
    projectName: `${proj.project_name} (Copy)`,
    mediaType: proj.media_type,
    originalFilename: proj.original_filename,
    originalFilePath: destSource,
    originalFileSize: proj.original_file_size,
    originalFormat: proj.original_format,
    duration: proj.duration,
    sourceLanguage: proj.source_language,
    targetLanguage: proj.target_language,
    defaultVoiceId: proj.default_voice_id,
    voiceSpeed: proj.voice_speed,
    voiceEmotion: proj.voice_emotion,
    mediaMeta: proj.media_meta,
  });
  res.status(201).json(buildProjectDetail(newId, req.user!.id));
});

app.delete('/api/projects/:id', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (isProjectActive(proj.id)) {
    requestCancelProject(proj.id);
  }
  const safeId = sanitizeId(proj.id);
  removeDirSafe(resolveSafePath(PROJECTS_DIR, safeId));
  removeDirSafe(resolveSafePath(EXPORTS_DIR, safeId));
  deleteProjectRecord(proj.id, req.user!.id);
  res.json({ ok: true });
});

// --- Pipeline Control (Start, Retry, Resume, Cancel, Refresh/Recover, Reset) ---

app.post('/api/projects/:id/start', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const started = startProjectPipeline(proj.id);
  res.json({ started, detail: buildProjectDetail(proj.id, req.user!.id) });
});

app.post('/api/projects/:id/retry', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const taskType = req.body?.taskType as string | undefined;
  const tasks = getTasksForProject(proj.id);
  for (const t of tasks) {
    if (taskType && t.task_type === taskType && t.status !== 'completed') {
      updateTask(t.id, { status: 'waiting', error_message: null, message: 'Queued for retry' });
    } else if (!taskType && (t.status === 'failed' || t.status === 'cancelled')) {
      updateTask(t.id, { status: 'waiting', error_message: null, message: 'Queued for retry' });
    }
  }
  const started = startProjectPipeline(proj.id);
  res.json({ started, detail: buildProjectDetail(proj.id, req.user!.id) });
});

app.post('/api/projects/:id/cancel', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  requestCancelProject(proj.id);
  res.json({ detail: buildProjectDetail(proj.id, req.user!.id) });
});

app.post('/api/projects/:id/refresh', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  // Recover interrupted orphaned processing tasks if no worker holds the lock
  if (!isProjectActive(proj.id)) {
    const tasks = getTasksForProject(proj.id);
    let recovered = false;
    for (const t of tasks) {
      if (t.status === 'processing' || t.status === 'uploading') {
        updateTask(t.id, {
          status: 'failed',
          error_message: 'Job was interrupted. Click Retry to resume from this checkpoint.',
        });
        recovered = true;
      }
    }
    if (recovered) {
      updateProject(proj.id, { status: 'failed', error_message: 'Job interrupted — ready to retry.' });
    }
  }
  res.json({
    active: isProjectActive(proj.id),
    detail: buildProjectDetail(proj.id, req.user!.id),
  });
});

app.post('/api/projects/:id/reset', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (isProjectActive(proj.id)) {
    res.status(409).json({ error: 'Please cancel active processing before resetting the project.' });
    return;
  }
  const safeId = sanitizeId(proj.id);
  const dirs = ensureProjectDirs(safeId);
  // Remove generated artifacts while keeping the original uploaded file intact
  removeDirSafe(dirs.segments);
  removeDirSafe(dirs.temp);
  fs.mkdirSync(dirs.segments, { recursive: true });
  fs.mkdirSync(dirs.temp, { recursive: true });
  removeFileSafe(resolveSafePath(dirs.root, 'translated_synced.wav'));
  removeFileSafe(resolveSafePath(dirs.root, 'raw_transcript.txt'));
  clearTranscriptsForProject(proj.id);
  resetProjectTasks(proj.id, true);
  updateProject(proj.id, {
    status: 'pending',
    progress: 8,
    detected_language: null,
    error_message: null,
    waveform_translated: [],
  });
  res.json(buildProjectDetail(proj.id, req.user!.id));
});

// --- Server-Sent Events (Real-Time Progress) ---

app.get('/api/projects/:id/events', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const onEvent = (evt: unknown) => {
    res.write(`data: ${JSON.stringify(evt)}\n\n`);
  };
  const channel = `project:${proj.id}`;
  pipelineEvents.on(channel, onEvent);

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    pipelineEvents.off(channel, onEvent);
  });
});

// --- Transcript Editor Routes ---

app.post('/api/projects/:id/transcripts', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { start, end } = clampSegmentTimes(
    Number(req.body?.start_time ?? 0),
    Number(req.body?.end_time ?? 3),
    proj.duration || 60,
  );
  const seg = addTranscriptSegment(proj.id, {
    original_text: String(req.body?.original_text || '').trim() || 'New sentence',
    translated_text: String(req.body?.translated_text || '').trim(),
    start_time: start,
    end_time: end,
    speaker_id: String(req.body?.speaker_id || 'Speaker 1').trim(),
  });
  res.status(201).json(seg);
});

app.patch('/api/projects/:id/transcripts/:segmentId', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const seg = getTranscriptById(req.params.segmentId, proj.id);
  if (!seg) {
    res.status(404).json({ error: 'Transcript segment not found.' });
    return;
  }

  const patch: Parameters<typeof updateTranscriptSegment>[2] = {};
  if (typeof req.body?.original_text === 'string') patch.original_text = req.body.original_text;
  if (typeof req.body?.translated_text === 'string') patch.translated_text = req.body.translated_text;
  if (typeof req.body?.speaker_id === 'string') patch.speaker_id = req.body.speaker_id;
  if (req.body?.voice_id !== undefined) patch.voice_id = req.body.voice_id || null;
  if (req.body?.emotion !== undefined) patch.emotion = req.body.emotion || null;
  if (req.body?.speed !== undefined) {
    patch.speed = req.body.speed === null ? null : Math.max(0.75, Math.min(1.5, Number(req.body.speed) || 1.0));
  }

  if (req.body?.start_time !== undefined || req.body?.end_time !== undefined) {
    const clamped = clampSegmentTimes(
      Number(req.body?.start_time ?? seg.start_time),
      Number(req.body?.end_time ?? seg.end_time),
      proj.duration || 3600,
    );
    patch.start_time = clamped.start;
    patch.end_time = clamped.end;
  }

  // Detect if audio needs regeneration (cache key changed!)
  const nextText = (patch.translated_text ?? seg.translated_text).trim();
  const nextVoice = patch.voice_id !== undefined ? (patch.voice_id || proj.default_voice_id) : (seg.voice_id || proj.speaker_voices[seg.speaker_id] || proj.default_voice_id);
  const nextEmotion = patch.emotion !== undefined ? (patch.emotion || proj.voice_emotion) : (seg.emotion || proj.voice_emotion);
  const nextSpeed = patch.speed !== undefined ? (patch.speed ?? proj.voice_speed) : (seg.speed ?? proj.voice_speed);

  const nextHash = buildSegmentCacheKey({
    text: nextText,
    targetLanguage: proj.target_language,
    voiceId: nextVoice,
    speed: nextSpeed,
    emotion: nextEmotion,
  });

  if (seg.content_hash && seg.content_hash !== nextHash && seg.audio_status === 'completed') {
    patch.audio_status = 'stale';
  }

  const updated = updateTranscriptSegment(seg.id, proj.id, patch);
  res.json(updated);
});

app.delete('/api/projects/:id/transcripts/:segmentId', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const seg = getTranscriptById(req.params.segmentId, proj.id);
  if (seg?.audio_file_path) removeFileSafe(seg.audio_file_path);
  deleteTranscriptSegment(req.params.segmentId, proj.id);
  res.json({ ok: true });
});

app.post('/api/projects/:id/transcripts/:segmentId/regenerate', async (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  try {
    const updated = await synthesizeSingleSegment(proj.id, req.params.segmentId, {
      voiceId: typeof req.body?.voiceId === 'string' ? req.body.voiceId : undefined,
      emotion: typeof req.body?.emotion === 'string' ? req.body.emotion : undefined,
      speed: req.body?.speed !== undefined ? Number(req.body.speed) : undefined,
    });
    res.json(updated);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Segment regeneration failed.' });
  }
});

app.post('/api/projects/:id/sync', async (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  try {
    const synced = await resyncProjectAudio(proj.id);
    res.json({ ok: true, waveform_translated: synced.waveform });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Audio synchronization failed.' });
  }
});

// --- Media Streaming Routes (with Range support!) ---

app.get('/api/projects/:id/media/original', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).end();
    return;
  }
  streamMediaWithRange(req, res, proj.original_file_path, getMimeForExt(proj.original_format));
});

app.get('/api/projects/:id/media/original-audio', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).end();
    return;
  }
  const dirs = ensureProjectDirs(proj.id);
  const wavPath = resolveSafePath(dirs.root, 'original_audio.wav');
  if (fs.existsSync(wavPath)) {
    streamMediaWithRange(req, res, wavPath, 'audio/wav');
  } else {
    streamMediaWithRange(req, res, proj.original_file_path, getMimeForExt(proj.original_format));
  }
});

app.get('/api/projects/:id/media/translated-audio', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).end();
    return;
  }
  const dirs = ensureProjectDirs(proj.id);
  const wavPath = resolveSafePath(dirs.root, 'translated_synced.wav');
  if (!fs.existsSync(wavPath)) {
    res.status(404).json({ error: 'Translated audio track has not been generated yet.' });
    return;
  }
  streamMediaWithRange(req, res, wavPath, 'audio/wav');
});

app.get('/api/projects/:id/segments/:segmentId/audio', (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  const seg = proj ? getTranscriptById(req.params.segmentId, proj.id) : null;
  if (!proj || !seg || !seg.audio_file_path) {
    res.status(404).end();
    return;
  }
  streamMediaWithRange(req, res, seg.audio_file_path, 'audio/wav');
});

// --- Exports ---

app.get('/api/exports', (req: AuthedRequest, res: Response) => {
  res.json({ exports: getExportsForUser(req.user!.id) });
});

app.post('/api/projects/:id/export', async (req: AuthedRequest, res: Response) => {
  const proj = getProjectById(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const format = (String(req.body?.format || (proj.media_type === 'video' ? 'mp4' : 'mp3')).toLowerCase()) as ExportFormat;
  if (!['mp4', 'mp3', 'wav', 'm4a'].includes(format)) {
    res.status(400).json({ error: 'Unsupported export format.' });
    return;
  }
  const codec = (String(req.body?.codec || 'h264').toLowerCase() === 'h265' ? 'h265' : 'h264') as VideoCodec;
  const qualityRaw = String(req.body?.quality || 'high').toLowerCase();
  const quality = (['high', 'balanced', 'compact'].includes(qualityRaw) ? qualityRaw : 'high') as QualityPreset;
  const includeOriginalTrack = Boolean(req.body?.includeOriginalTrack);

  try {
    const exp = await runProjectExport({
      projectId: proj.id,
      format,
      codec,
      quality,
      includeOriginalTrack,
    });
    res.status(201).json(exp);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed.' });
  }
});

app.post('/api/exports/:exportId/retry', async (req: AuthedRequest, res: Response) => {
  const existing = getExportById(req.params.exportId);
  const proj = existing ? getProjectById(existing.project_id, req.user!.id) : null;
  if (!existing || !proj) {
    res.status(404).json({ error: 'Export not found.' });
    return;
  }
  try {
    const retried = await runProjectExport({
      projectId: proj.id,
      format: existing.output_format,
      codec: existing.codec === 'h265' ? 'h265' : 'h264',
      quality: existing.quality,
      includeOriginalTrack: existing.include_original_track,
    });
    res.json(retried);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Export retry failed.' });
  }
});

app.post('/api/exports/:exportId/cancel', (req: AuthedRequest, res: Response) => {
  const existing = getExportById(req.params.exportId);
  const proj = existing ? getProjectById(existing.project_id, req.user!.id) : null;
  if (!existing || !proj) {
    res.status(404).json({ error: 'Export not found.' });
    return;
  }
  const cancelled = updateExportRecord(existing.id, { status: 'cancelled' });
  res.json(cancelled);
});

app.get('/api/exports/:exportId/download', (req: AuthedRequest, res: Response) => {
  const existing = getExportById(req.params.exportId);
  const proj = existing ? getProjectById(existing.project_id, req.user!.id) : null;
  if (!existing || !proj || !isPathInsideDataRoot(existing.output_file_path) || !fs.existsSync(existing.output_file_path)) {
    res.status(404).json({ error: 'Export file not found.' });
    return;
  }
  res.download(existing.output_file_path, sanitizeFilename(existing.output_filename));
});

// Fallback JSON error handler for unknown API routes
app.use('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VocaDub Studio server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VocaDub Studio server:', err);
  process.exit(1);
});
