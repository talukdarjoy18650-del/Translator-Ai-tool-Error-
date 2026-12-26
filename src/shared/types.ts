export type MediaType = 'video' | 'audio';

export type TaskStatus =
  | 'pending'
  | 'uploading'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'waiting'
  | 'skipped';

export type ProjectStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'archived';

export type TaskType =
  | 'file_upload'
  | 'audio_extraction'
  | 'speech_recognition'
  | 'language_detection'
  | 'transcription'
  | 'text_translation'
  | 'voice_generation'
  | 'audio_synchronization'
  | 'audio_replacement'
  | 'video_rendering'
  | 'export';

export type ExportFormat = 'mp4' | 'mp3' | 'wav' | 'm4a';
export type VideoCodec = 'h264' | 'h265';
export type QualityPreset = 'high' | 'balanced' | 'compact';

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  is_guest: boolean;
  created_at: string;
}

export interface LanguageConfig {
  code: string;
  name: string;
  nativeName: string;
  bcp47: string;
  rtl?: boolean;
  featured?: boolean;
}

export interface VoiceConfig {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'neutral';
  style: string;
  description: string;
  supportedLanguages: string[];
  defaultEmotion: string;
}

export interface MediaMetadata {
  duration: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  sampleRate?: number;
  channels?: number;
  bitrate?: number;
  hasAudio: boolean;
  hasVideo: boolean;
  formatName?: string;
}

export interface ProjectRecord {
  id: string;
  user_id: string;
  job_id: string;
  project_name: string;
  media_type: MediaType;
  original_filename: string;
  original_file_path: string;
  original_file_size: number;
  original_format: string;
  duration: number;
  source_language: string;
  detected_language: string | null;
  target_language: string;
  default_voice_id: string;
  voice_speed: number;
  voice_stability: number;
  voice_similarity: number;
  voice_emotion: string;
  speaker_voices: Record<string, string>;
  status: ProjectStatus;
  progress: number;
  error_message: string | null;
  media_meta: MediaMetadata | null;
  waveform_original: number[];
  waveform_translated: number[];
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface TaskRecord {
  id: string;
  project_id: string;
  job_id: string;
  task_order: number;
  task_type: TaskType;
  label: string;
  status: TaskStatus;
  progress: number;
  message: string | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  attempts: number;
}

export interface TranscriptSegment {
  id: string;
  project_id: string;
  segment_index: number;
  original_text: string;
  translated_text: string;
  start_time: number;
  end_time: number;
  speaker_id: string;
  voice_id: string | null;
  emotion: string | null;
  speed: number | null;
  audio_status: 'pending' | 'processing' | 'completed' | 'failed' | 'stale';
  audio_file_path: string | null;
  audio_duration: number | null;
  audio_waveform: number[];
  content_hash: string | null;
  error_message: string | null;
  updated_at: string;
}

export interface ExportRecord {
  id: string;
  project_id: string;
  project_name?: string;
  output_file_path: string;
  output_filename: string;
  output_format: ExportFormat;
  codec: string | null;
  quality: QualityPreset;
  include_original_track: boolean;
  file_size: number;
  status: TaskStatus;
  progress: number;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface UserSettings {
  user_id: string;
  default_source_language: string;
  default_target_language: string;
  default_voice_id: string;
  default_voice_speed: number;
  default_voice_emotion: string;
  default_export_format: ExportFormat;
  default_video_quality: QualityPreset;
  default_audio_quality: QualityPreset;
  auto_save: boolean;
  theme: 'dark' | 'light';
}

export interface ProjectDetail {
  project: ProjectRecord;
  tasks: TaskRecord[];
  transcripts: TranscriptSegment[];
  exports: ExportRecord[];
  stats: {
    completedTasks: number;
    pendingTasks: number;
    failedTasks: number;
    totalTasks: number;
    currentTask: TaskRecord | null;
    estimatedRemainingSeconds: number | null;
    processingSpeed: string | null;
  };
}

export interface DashboardSummary {
  stats: {
    totalProjects: number;
    activeJobs: number;
    completedProjects: number;
    failedProjects: number;
    archivedProjects: number;
    totalExports: number;
  };
  recentProjects: ProjectRecord[];
  activeProjects: ProjectRecord[];
  serviceStatus: {
    ffmpegAvailable: boolean;
    ffprobeAvailable: boolean;
    geminiConfigured: boolean;
    h265Available: boolean;
    speechModel: string;
    translationModel: string;
    ttsModel: string;
  };
}

export interface PipelineEvent {
  type: 'project_updated' | 'task_updated' | 'transcript_updated' | 'export_updated' | 'log';
  projectId: string;
  payload: unknown;
  timestamp: string;
}
