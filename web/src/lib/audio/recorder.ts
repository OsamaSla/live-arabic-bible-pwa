/**
 * Local-only session recording on the host microphone stream.
 * Chunks are kept in memory and nothing is uploaded until the host explicitly
 * saves or emails the finished session.
 */

/** Opus speech bitrate: ~10.8 MB per hour, well under the email attachment cap. */
const RECORDING_BITS_PER_SECOND = 24_000;
const CHUNK_TIMESLICE_MS = 5000;

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

export interface RecordingResult {
  blob: Blob;
  /** Base MIME type without codec parameters, e.g. "audio/webm". */
  mimeType: string;
  /** Full recorder MIME type, e.g. "audio/webm;codecs=opus". */
  recorderMimeType: string;
}

export interface SessionRecorderOptions {
  onError?: (err: Error) => void;
}

/** Picks the best MediaRecorder MIME type this browser supports (null = let the browser choose). */
export function pickRecorderMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const type of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      // keep probing
    }
  }
  return null;
}

/** "audio/webm;codecs=opus" -> "audio/webm". */
export function baseAudioMimeType(mimeType: string): string {
  return (mimeType.split(';')[0] ?? '').trim().toLowerCase();
}

export class SessionRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stopPromise: Promise<RecordingResult | null> | null = null;
  private onError?: (err: Error) => void;

  static isSupported(): boolean {
    return typeof MediaRecorder !== 'undefined' && typeof MediaStream !== 'undefined';
  }

  get active(): boolean {
    return this.recorder !== null && this.recorder.state !== 'inactive';
  }

  get paused(): boolean {
    return this.recorder?.state === 'paused';
  }

  /** Starts recording from a live microphone stream. Returns false when unsupported or refused. */
  start(stream: MediaStream, opts: SessionRecorderOptions = {}): boolean {
    if (this.recorder) return false;
    if (!SessionRecorder.isSupported()) return false;
    this.onError = opts.onError;
    const chosen = pickRecorderMimeType();

    let rec: MediaRecorder | null = null;
    try {
      rec = chosen
        ? new MediaRecorder(stream, { mimeType: chosen, audioBitsPerSecond: RECORDING_BITS_PER_SECOND })
        : new MediaRecorder(stream);
    } catch {
      try {
        rec = chosen ? new MediaRecorder(stream) : null;
      } catch {
        rec = null;
      }
    }
    if (!rec) return false;

    this.chunks = [];
    rec.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) this.chunks.push(event.data);
    };
    rec.onerror = () => {
      this.onError?.(new Error('MediaRecorder error'));
    };
    try {
      rec.start(CHUNK_TIMESLICE_MS);
    } catch {
      return false;
    }
    this.recorder = rec;
    return true;
  }

  pause(): void {
    if (this.recorder?.state === 'recording') {
      try {
        this.recorder.pause();
      } catch {
        // ignore
      }
    }
  }

  resume(): void {
    if (this.recorder?.state === 'paused') {
      try {
        this.recorder.resume();
      } catch {
        // ignore
      }
    }
  }

  /** Stops recording and resolves with the combined recording (or null when empty). */
  stop(): Promise<RecordingResult | null> {
    if (this.stopPromise) return this.stopPromise;
    const rec = this.recorder;
    if (!rec) return Promise.resolve(null);
    this.recorder = null;
    const fallback = pickRecorderMimeType() ?? 'audio/webm';

    this.stopPromise = new Promise<RecordingResult | null>((resolve) => {
      let settled = false;
      const finalize = (): void => {
        if (settled) return;
        settled = true;
        const fullMime = rec.mimeType || fallback;
        const baseMime = baseAudioMimeType(fullMime) || 'audio/webm';
        const blob = new Blob(this.chunks, { type: baseMime });
        this.chunks = [];
        resolve(blob.size > 0 ? { blob, mimeType: baseMime, recorderMimeType: fullMime } : null);
      };
      if (rec.state === 'inactive') {
        finalize();
        return;
      }
      rec.onstop = finalize;
      try {
        rec.stop();
      } catch {
        finalize();
      }
    });
    return this.stopPromise;
  }
}
