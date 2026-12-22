import type { AudioSegmentSpec } from './createTimelineTypes';

const THUMB_WIDTH = 160;
const THUMB_HEIGHT = 90;
const VIDEO_EXTRACT_TIMEOUT_MS = 8000;
const AUDIO_FETCH_TIMEOUT_MS = 8000;
const DEFAULT_FALLBACK_DURATION_SEC = 6;
const AUTO_DUCK_GAIN_RATIO = 0.22;
const SEEK_DRIFT_TOLERANCE_SEC = 0.85;
const PAUSED_SEEK_TOLERANCE_SEC = 0.06;

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  if (value < 0) return 0;
  if (value > 1) return value <= 100 ? Math.min(1, value / 100) : 1;
  return value;
}

function buildFallbackThumbnails(count: number, fallbackThumb?: string): string[] {
  if (!fallbackThumb) return [];
  return Array.from({ length: count }, () => fallbackThumb);
}

function cleanupVideoElement(video: HTMLVideoElement): void {
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    // Ignore browser media cleanup errors on detached elements
  }
}

function drawCoverVideoFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  targetW: number,
  targetH: number
): void {
  const vw = video.videoWidth || targetW;
  const vh = video.videoHeight || targetH;
  const scale = Math.max(targetW / vw, targetH / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const offsetX = (targetW - drawW) * 0.5;
  const offsetY = (targetH - drawH) * 0.5;
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
}

function loadVideoMetadataElement(
  srcUrl: string,
  useCrossOrigin: boolean,
  timeoutMs: number
): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    if (timeoutMs <= 50 || typeof document === 'undefined') {
      resolve(null);
      return;
    }

    const video = document.createElement('video');
    if (useCrossOrigin) {
      video.crossOrigin = 'anonymous';
    }
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    let settled = false;
    const finish = (result: HTMLVideoElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', handleLoaded);
      video.removeEventListener('error', handleError);
      if (!result) {
        cleanupVideoElement(video);
      }
      resolve(result);
    };

    const handleLoaded = () => finish(video);
    const handleError = () => finish(null);

    const timer = window.setTimeout(() => finish(null), timeoutMs);
    video.addEventListener('loadedmetadata', handleLoaded, { once: true });
    video.addEventListener('error', handleError, { once: true });
    video.src = srcUrl;
    video.load();
  });
}

function seekVideoToTimestamp(
  video: HTMLVideoElement,
  targetSec: number,
  timeoutMs: number
): Promise<boolean> {
  return new Promise((resolve) => {
    if (timeoutMs <= 30) {
      resolve(false);
      return;
    }

    if (Math.abs(video.currentTime - targetSec) < 0.008 && video.readyState >= 2) {
      resolve(true);
      return;
    }

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      resolve(ok);
    };

    const onSeeked = () => finish(true);
    const onError = () => finish(false);
    const timer = window.setTimeout(() => finish(video.readyState >= 2), timeoutMs);

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });

    try {
      video.currentTime = targetSec;
    } catch {
      finish(false);
    }
  });
}

/**
 * Extracts real duration and evenly spaced 160x90 JPEG frame thumbnails from a video URL.
 * Gracefully handles CORS-restricted external URLs and enforces an 8s timeout so it never throws or hangs.
 */
export async function extractVideoMetadataAndThumbnails(
  srcUrl: string,
  count = 8,
  fallbackThumb?: string
): Promise<{ durationSec: number; thumbnails: string[] }> {
  const safeCount = Math.max(1, Math.min(32, Math.round(count || 8)));
  const fallbackList = buildFallbackThumbnails(safeCount, fallbackThumb);

  if (!srcUrl || typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      durationSec: DEFAULT_FALLBACK_DURATION_SEC,
      thumbnails: fallbackList,
    };
  }

  const deadlineMs = performance.now() + VIDEO_EXTRACT_TIMEOUT_MS;
  const remainingMs = () => Math.max(0, Math.round(deadlineMs - performance.now()));

  let corsVideo: HTMLVideoElement | null = null;
  try {
    corsVideo = await loadVideoMetadataElement(
      srcUrl,
      true,
      Math.min(5000, remainingMs())
    );

    if (!corsVideo) {
      const noCorsVideo = await loadVideoMetadataElement(srcUrl, false, remainingMs());
      if (!noCorsVideo) {
        return {
          durationSec: DEFAULT_FALLBACK_DURATION_SEC,
          thumbnails: fallbackList,
        };
      }
      const rawDur = noCorsVideo.duration;
      const durationSec =
        Number.isFinite(rawDur) && rawDur > 0.05
          ? Number(rawDur.toFixed(3))
          : DEFAULT_FALLBACK_DURATION_SEC;
      cleanupVideoElement(noCorsVideo);
      return {
        durationSec,
        thumbnails: fallbackList,
      };
    }

    const rawDuration = corsVideo.duration;
    const durationSec =
      Number.isFinite(rawDuration) && rawDuration > 0.05
        ? Number(rawDuration.toFixed(3))
        : DEFAULT_FALLBACK_DURATION_SEC;

    const canvas = document.createElement('canvas');
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { durationSec, thumbnails: fallbackList };
    }

    corsVideo.preload = 'auto';
    const captured: string[] = [];

    for (let i = 0; i < safeCount; i += 1) {
      const leftMs = remainingMs();
      if (leftMs <= 60) break;

      const ratio = safeCount === 1 ? 0.15 : (i + 0.5) / safeCount;
      const maxSeek = Math.max(0.04, durationSec - 0.05);
      const targetSec = Math.min(Math.max(0.04, durationSec * ratio), maxSeek);

      const perSeekBudgetMs = Math.max(
        140,
        Math.min(1400, Math.floor(leftMs / Math.max(1, safeCount - i)))
      );
      const seekOk = await seekVideoToTimestamp(corsVideo, targetSec, perSeekBudgetMs);
      if (!seekOk && captured.length === 0 && corsVideo.readyState < 2) {
        break;
      }

      try {
        drawCoverVideoFrame(ctx, corsVideo, THUMB_WIDTH, THUMB_HEIGHT);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        if (dataUrl && dataUrl.startsWith('data:image/')) {
          captured.push(dataUrl);
        }
      } catch {
        // Tainted canvas due to missing CORS headers on frame response -> fall back cleanly
        return {
          durationSec,
          thumbnails: fallbackList,
        };
      }
    }

    if (captured.length === 0) {
      return {
        durationSec,
        thumbnails: fallbackList,
      };
    }

    while (captured.length < safeCount) {
      captured.push(captured[captured.length - 1]);
    }

    return {
      durationSec,
      thumbnails: captured,
    };
  } catch {
    return {
      durationSec: DEFAULT_FALLBACK_DURATION_SEC,
      thumbnails: fallbackList,
    };
  } finally {
    if (corsVideo) {
      cleanupVideoElement(corsVideo);
    }
  }
}

function buildDeterministicFallbackPeaks(seedInput: string, barCount: number): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedInput.length; i += 1) {
    hash ^= seedInput.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0 || 0x9e3779b9;

  const peaks: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const rand = (state >>> 0) / 0xffffffff;
    // Create natural speech-syllable cadence with brief breath pauses
    const phraseEnvelope = Math.abs(Math.sin((i / Math.max(1, barCount)) * Math.PI * 5.5));
    const isPause = phraseEnvelope < 0.16;
    const rawLevel = isPause ? 0.04 + rand * 0.12 : phraseEnvelope * (0.42 + rand * 0.58);
    const scaled = Math.round(18 + Math.min(1, Math.max(0, rawLevel)) * (96 - 18));
    peaks.push(Math.min(96, Math.max(18, scaled)));
  }
  return peaks;
}

function probeAudioDurationFallback(srcUrl: string, timeoutMs = 2500): Promise<number> {
  return new Promise((resolve) => {
    if (!srcUrl || typeof Audio === 'undefined') {
      resolve(DEFAULT_FALLBACK_DURATION_SEC);
      return;
    }

    const audio = new Audio();
    audio.preload = 'metadata';

    let settled = false;
    const finish = (dur: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('error', onError);
      try {
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // Ignore cleanup errors
      }
      resolve(dur);
    };

    const onLoaded = () => {
      const d = audio.duration;
      finish(
        Number.isFinite(d) && d > 0.05 ? Number(d.toFixed(3)) : DEFAULT_FALLBACK_DURATION_SEC
      );
    };
    const onError = () => finish(DEFAULT_FALLBACK_DURATION_SEC);
    const timer = window.setTimeout(() => finish(DEFAULT_FALLBACK_DURATION_SEC), timeoutMs);

    audio.addEventListener('loadedmetadata', onLoaded, { once: true });
    audio.addEventListener('error', onError, { once: true });
    audio.src = srcUrl;
  });
}

/**
 * Fetches and decodes audio via Web Audio API, computing normalized [18..96] RMS/peak integers
 * so speech syllables and pauses render accurately on the curved A1/A2 ribbons.
 */
export async function extractAudioWaveformAndDuration(
  srcUrl: string,
  barCount = 64
): Promise<{ durationSec: number; peaks: number[] }> {
  const safeBarCount = Math.max(4, Math.min(512, Math.round(barCount || 64)));

  if (!srcUrl || typeof window === 'undefined') {
    return {
      durationSec: DEFAULT_FALLBACK_DURATION_SEC,
      peaks: buildDeterministicFallbackPeaks(srcUrl || 'wonder-audio', safeBarCount),
    };
  }

  const AudioCtx =
    window.AudioContext ?? (window as unknown as WebkitWindow).webkitAudioContext;

  if (!AudioCtx) {
    const durationSec = await probeAudioDurationFallback(srcUrl);
    return {
      durationSec,
      peaks: buildDeterministicFallbackPeaks(srcUrl, safeBarCount),
    };
  }

  const controller = new AbortController();
  const fetchTimer = window.setTimeout(() => controller.abort(), AUDIO_FETCH_TIMEOUT_MS);
  let audioCtx: AudioContext | null = null;

  try {
    const response = await fetch(srcUrl, { signal: controller.signal });
    window.clearTimeout(fetchTimer);

    if (!response.ok) {
      throw new Error(`Audio fetch failed with status ${response.status}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    audioCtx = new AudioCtx();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));

    const durationSec =
      Number.isFinite(audioBuffer.duration) && audioBuffer.duration > 0.05
        ? Number(audioBuffer.duration.toFixed(3))
        : DEFAULT_FALLBACK_DURATION_SEC;

    const channelCount = Math.max(1, audioBuffer.numberOfChannels);
    const channels: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, channelCount); c += 1) {
      channels.push(audioBuffer.getChannelData(c));
    }

    const totalSamples = audioBuffer.length;
    if (totalSamples === 0) {
      return {
        durationSec,
        peaks: Array.from({ length: safeBarCount }, () => 18),
      };
    }

    const rawEnergies = new Float64Array(safeBarCount);
    let maxEnergy = 0;

    for (let b = 0; b < safeBarCount; b += 1) {
      const startSample = Math.floor((b * totalSamples) / safeBarCount);
      const endSample = Math.max(
        startSample + 1,
        Math.floor(((b + 1) * totalSamples) / safeBarCount)
      );
      const bucketLen = endSample - startSample;
      const stride = Math.max(1, Math.floor(bucketLen / 512));

      let sumSquares = 0;
      let peakAbs = 0;
      let sampleCount = 0;

      for (let idx = startSample; idx < endSample; idx += stride) {
        let mono = 0;
        for (let c = 0; c < channels.length; c += 1) {
          mono += channels[c][idx] ?? 0;
        }
        mono /= channels.length;

        const absVal = Math.abs(mono);
        sumSquares += mono * mono;
        if (absVal > peakAbs) {
          peakAbs = absVal;
        }
        sampleCount += 1;
      }

      const rms = sampleCount > 0 ? Math.sqrt(sumSquares / sampleCount) : 0;
      const blendedEnergy = rms * 0.65 + peakAbs * 0.35;
      rawEnergies[b] = blendedEnergy;
      if (blendedEnergy > maxEnergy) {
        maxEnergy = blendedEnergy;
      }
    }

    if (maxEnergy <= 1e-5) {
      return {
        durationSec,
        peaks: Array.from({ length: safeBarCount }, () => 18),
      };
    }

    const peaks: number[] = [];
    for (let b = 0; b < safeBarCount; b += 1) {
      const normalized = Math.min(1, Math.max(0, rawEnergies[b] / maxEnergy));
      const perceptual = Math.pow(normalized, 0.78);
      const barValue = Math.round(18 + perceptual * (96 - 18));
      peaks.push(Math.min(96, Math.max(18, barValue)));
    }

    return {
      durationSec,
      peaks,
    };
  } catch {
    window.clearTimeout(fetchTimer);
    const durationSec = await probeAudioDurationFallback(srcUrl);
    return {
      durationSec,
      peaks: buildDeterministicFallbackPeaks(srcUrl, safeBarCount),
    };
  } finally {
    if (audioCtx && audioCtx.state !== 'closed') {
      try {
        await audioCtx.close();
      } catch {
        // Ignore close errors on temporary decoding context
      }
    }
  }
}

/**
 * Decodes an uploaded video URL via Web Audio API to check whether it contains a real
 * non-silent embedded audio track and returns its normalized waveform peaks + duration.
 * Returns `{ hasAudio: false }` cleanly when a video is silent or undecodable.
 */
export async function probeVideoEmbeddedAudio(
  srcUrl: string,
  barCount = 64
): Promise<{ hasAudio: boolean; durationSec: number; peaks: number[] }> {
  const safeBarCount = Math.max(4, Math.min(512, Math.round(barCount || 64)));
  if (!srcUrl || typeof window === 'undefined') {
    return { hasAudio: false, durationSec: 0, peaks: [] };
  }

  const AudioCtx =
    window.AudioContext ?? (window as unknown as WebkitWindow).webkitAudioContext;
  if (!AudioCtx) {
    return { hasAudio: false, durationSec: 0, peaks: [] };
  }

  const controller = new AbortController();
  const fetchTimer = window.setTimeout(() => controller.abort(), AUDIO_FETCH_TIMEOUT_MS);
  let audioCtx: AudioContext | null = null;

  try {
    const response = await fetch(srcUrl, { signal: controller.signal });
    window.clearTimeout(fetchTimer);
    if (!response.ok) return { hasAudio: false, durationSec: 0, peaks: [] };

    const arrayBuffer = await response.arrayBuffer();
    audioCtx = new AudioCtx();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));

    const durationSec =
      Number.isFinite(audioBuffer.duration) && audioBuffer.duration > 0.1
        ? Number(audioBuffer.duration.toFixed(3))
        : 0;
    const totalSamples = audioBuffer.length;
    if (durationSec <= 0 || totalSamples === 0) {
      return { hasAudio: false, durationSec: 0, peaks: [] };
    }

    const channelCount = Math.max(1, Math.min(2, audioBuffer.numberOfChannels));
    const channels: Float32Array[] = [];
    for (let c = 0; c < channelCount; c += 1) {
      channels.push(audioBuffer.getChannelData(c));
    }

    const rawEnergies = new Float64Array(safeBarCount);
    let maxEnergy = 0;
    for (let b = 0; b < safeBarCount; b += 1) {
      const startSample = Math.floor((b * totalSamples) / safeBarCount);
      const endSample = Math.max(
        startSample + 1,
        Math.floor(((b + 1) * totalSamples) / safeBarCount)
      );
      const stride = Math.max(1, Math.floor((endSample - startSample) / 512));
      let sumSq = 0;
      let peakAbs = 0;
      let count = 0;
      for (let idx = startSample; idx < endSample; idx += stride) {
        let mono = 0;
        for (let c = 0; c < channels.length; c += 1) {
          mono += channels[c][idx] ?? 0;
        }
        mono /= channels.length;
        const a = Math.abs(mono);
        sumSq += mono * mono;
        if (a > peakAbs) peakAbs = a;
        count += 1;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      const energy = rms * 0.65 + peakAbs * 0.35;
      rawEnergies[b] = energy;
      if (energy > maxEnergy) maxEnergy = energy;
    }

    if (maxEnergy <= 1e-4) {
      return { hasAudio: false, durationSec, peaks: [] };
    }

    const peaks: number[] = [];
    for (let b = 0; b < safeBarCount; b += 1) {
      const normalized = Math.min(1, Math.max(0, rawEnergies[b] / maxEnergy));
      const perceptual = Math.pow(normalized, 0.78);
      peaks.push(Math.min(96, Math.max(18, Math.round(18 + perceptual * (96 - 18)))));
    }

    return { hasAudio: true, durationSec, peaks };
  } catch {
    window.clearTimeout(fetchTimer);
    return { hasAudio: false, durationSec: 0, peaks: [] };
  } finally {
    if (audioCtx && audioCtx.state !== 'closed') {
      try {
        await audioCtx.close();
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

/**
 * Clamps a segment playback rate into the supported [0.5, 2.0] range (default 1.0).
 */
export function clampPlaybackRate(rate?: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return 1;
  return Math.min(2, Math.max(0.5, rate));
}

/**
 * CapCut-style magnetic ripple helper that packs sequential segments back-to-back
 * with zero gaps (`timelineStartSec` accumulating `Math.max(0.5, (seg.trimOut - seg.trimIn) / rate)`).
 */
export function computeMagneticTrackLayout<
  T extends { trimIn: number; trimOut: number; timelineStartSec: number; playbackRate?: number },
>(segments: T[]): T[] {
  let cursorSec = 0;
  return segments.map((seg) => {
    const rate = clampPlaybackRate(seg.playbackRate);
    const clipDuration = Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
    const timelineStartSec = Number(cursorSec.toFixed(4));
    cursorSec += clipDuration;
    return {
      ...seg,
      timelineStartSec,
    };
  });
}

/**
 * Given timeline playhead `timeSec`, returns the segment covering `timeSec` and
 * the exact `sourceTimeSec = segment.trimIn + (timeSec - segment.timelineStartSec) * rate`.
 */
export function findActiveSegmentAtTime<
  T extends { trimIn: number; trimOut: number; timelineStartSec: number; playbackRate?: number },
>(
  segments: T[],
  timeSec: number
): { segment: T; sourceTimeSec: number; index: number } | null {
  if (!Number.isFinite(timeSec) || timeSec < 0 || segments.length === 0) {
    return null;
  }

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const rate = clampPlaybackRate(segment.playbackRate);
    const startSec = segment.timelineStartSec;
    const durationSec = Math.max(0.5, (segment.trimOut - segment.trimIn) / rate);
    const endSec = startSec + durationSec;

    if (timeSec >= startSec && timeSec < endSec) {
      const sourceTimeSec = segment.trimIn + (timeSec - segment.timelineStartSec) * rate;
      return {
        segment,
        sourceTimeSec,
        index,
      };
    }
  }

  return null;
}

export interface StudioAudioMixerSyncParams {
  playing: boolean;
  timeSec: number;
  a1Segments: AudioSegmentSpec[];
  a2Segments: AudioSegmentSpec[];
  a1MasterVolume: number;
  a2MasterVolume: number;
  autoDuckA2: boolean;
  v1VideoElement?: HTMLVideoElement | null;
  v1MasterVolume?: number;
  v1Muted?: boolean;
}

/**
 * Real-time HTML5 `<audio>` mixer managing A1 (Voice narration), A2 (Music/Ambience),
 * and optional V1 `<video>` audio with CapCut/Premiere-style 22% auto-ducking.
 */
export class StudioRealtimeAudioMixer {
  private a1Elements = new Map<string, HTMLAudioElement>();

  private a2Elements = new Map<string, HTMLAudioElement>();

  private pendingPlayElements = new WeakSet<HTMLAudioElement>();

  private pendingMetadataElements = new WeakSet<HTMLAudioElement>();

  private desiredPlayback = new WeakMap<
    HTMLAudioElement,
    { active: boolean; targetSourceSec: number; rate: number }
  >();

  private attachedV1Video: HTMLVideoElement | null = null;

  private attachedV1BaseVolume = 1;

  private currentDuckGain = 1;

  private wasPlaying = false;

  private lastSyncPerfMs = 0;

  public attachV1VideoElement(
    videoElement: HTMLVideoElement | null,
    baseVolume = 1
  ): void {
    this.attachedV1Video = videoElement;
    this.attachedV1BaseVolume = clamp01(baseVolume);
  }

  public sync(params: StudioAudioMixerSyncParams): void {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      return;
    }

    const {
      playing,
      timeSec,
      a1Segments,
      a2Segments,
      a1MasterVolume,
      a2MasterVolume,
      autoDuckA2,
      v1VideoElement,
      v1MasterVolume,
      v1Muted,
    } = params;

    const safeA1Master = clamp01(a1MasterVolume);
    const safeA2Master = clamp01(a2MasterVolume);

    const activeA1 = findActiveSegmentAtTime(a1Segments, timeSec);
    const activeA2 = findActiveSegmentAtTime(a2Segments, timeSec);

    const isA1SpeechActive = Boolean(
      activeA1 &&
        !activeA1.segment.muted &&
        clamp01(activeA1.segment.volume) > 0.01 &&
        safeA1Master > 0.01
    );

    const shouldDuckA2 =
      autoDuckA2 &&
      isA1SpeechActive &&
      (activeA2 ? activeA2.segment.duckUnderA1 !== false : true);

    const targetDuckGain = shouldDuckA2 ? AUTO_DUCK_GAIN_RATIO : 1;
    const nowPerfMs = performance.now();
    const dtSec =
      this.lastSyncPerfMs > 0 ? Math.max(0, (nowPerfMs - this.lastSyncPerfMs) / 1000) : 0;
    this.lastSyncPerfMs = nowPerfMs;

    if (!playing || !this.wasPlaying || dtSec <= 0 || dtSec > 0.5) {
      this.currentDuckGain = targetDuckGain;
    } else {
      const timeConstantSec = targetDuckGain < this.currentDuckGain ? 0.06 : 0.15;
      const alpha = 1 - Math.exp(-dtSec / timeConstantSec);
      this.currentDuckGain += (targetDuckGain - this.currentDuckGain) * alpha;
      if (Math.abs(this.currentDuckGain - targetDuckGain) < 0.005) {
        this.currentDuckGain = targetDuckGain;
      }
    }

    this.wasPlaying = playing;

    this.syncTrackMap(
      this.a1Elements,
      a1Segments,
      activeA1,
      playing,
      timeSec,
      safeA1Master,
      1
    );

    this.syncTrackMap(
      this.a2Elements,
      a2Segments,
      activeA2,
      playing,
      timeSec,
      safeA2Master,
      this.currentDuckGain
    );

    const targetV1 = v1VideoElement !== undefined ? v1VideoElement : this.attachedV1Video;
    if (targetV1) {
      const baseV1Vol =
        v1MasterVolume !== undefined ? clamp01(v1MasterVolume) : this.attachedV1BaseVolume;
      if (v1Muted) {
        targetV1.muted = true;
      } else if (!playing) {
        if (v1Muted !== undefined) {
          targetV1.muted = v1Muted;
        }
      } else {
        targetV1.muted = false;
        const v1DuckedVol = clamp01(
          baseV1Vol * (autoDuckA2 && isA1SpeechActive ? AUTO_DUCK_GAIN_RATIO : 1)
        );
        targetV1.volume = v1DuckedVol;
      }
    }
  }

  public dispose(): void {
    this.clearTrackMap(this.a1Elements);
    this.clearTrackMap(this.a2Elements);
    this.attachedV1Video = null;
    this.wasPlaying = false;
    this.currentDuckGain = 1;
    this.lastSyncPerfMs = 0;
  }

  private syncTrackMap(
    elementMap: Map<string, HTMLAudioElement>,
    segments: AudioSegmentSpec[],
    activeMatch: { segment: AudioSegmentSpec; sourceTimeSec: number; index: number } | null,
    playing: boolean,
    timeSec: number,
    masterVolume: number,
    duckMultiplier: number
  ): void {
    const validIds = new Set<string>();
    for (const seg of segments) {
      if (seg.sourceUrl) {
        validIds.add(seg.segmentId);
      }
    }

    for (const [segmentId, audio] of elementMap.entries()) {
      if (!validIds.has(segmentId)) {
        this.teardownAudioElement(audio);
        elementMap.delete(segmentId);
      }
    }

    for (const seg of segments) {
      if (!seg.sourceUrl) continue;

      let audio = elementMap.get(seg.segmentId);
      if (!audio) {
        audio = new Audio();
        audio.preload = 'auto';
        audio.dataset.sourceUrl = seg.sourceUrl;
        audio.src = seg.sourceUrl;
        audio.load();
        elementMap.set(seg.segmentId, audio);
      } else if (audio.dataset.sourceUrl !== seg.sourceUrl) {
        audio.pause();
        audio.dataset.sourceUrl = seg.sourceUrl;
        audio.src = seg.sourceUrl;
        audio.load();
      }

      const isThisActive = Boolean(
        playing &&
          activeMatch &&
          activeMatch.segment.segmentId === seg.segmentId &&
          !seg.muted &&
          masterVolume > 0.001 &&
          clamp01(seg.volume) > 0.001
      );

      const rate = clampPlaybackRate(seg.playbackRate);
      const segDuration = Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
      const segElapsed = Math.max(0, timeSec - seg.timelineStartSec);
      const segRemaining = Math.max(0, segDuration - segElapsed);
      let fadeGain = 1;
      if (seg.fadeInSec && seg.fadeInSec > 0.05 && segElapsed < seg.fadeInSec) {
        fadeGain = Math.min(fadeGain, clamp01(segElapsed / seg.fadeInSec));
      }
      if (seg.fadeOutSec && seg.fadeOutSec > 0.05 && segRemaining < seg.fadeOutSec) {
        fadeGain = Math.min(fadeGain, clamp01(segRemaining / seg.fadeOutSec));
      }

      const computedVolume = clamp01(
        masterVolume * clamp01(seg.volume) * duckMultiplier * fadeGain
      );
      audio.volume = computedVolume;
      audio.muted = Boolean(seg.muted);

      if (!isThisActive || !activeMatch) {
        this.desiredPlayback.set(audio, { active: false, targetSourceSec: 0, rate });
        if (!audio.paused) {
          audio.pause();
        }
        continue;
      }

      if (Math.abs(audio.playbackRate - rate) > 0.001) {
        audio.playbackRate = rate;
      }

      const targetSourceSec = Math.max(0, activeMatch.sourceTimeSec);
      this.desiredPlayback.set(audio, { active: true, targetSourceSec, rate });

      if (audio.readyState < 1) {
        if (!this.pendingMetadataElements.has(audio)) {
          const audioRef = audio;
          this.pendingMetadataElements.add(audioRef);
          const onMetadata = () => {
            this.pendingMetadataElements.delete(audioRef);
            const desired = this.desiredPlayback.get(audioRef);
            if (!desired || !desired.active) return;
            try {
              if (Math.abs(audioRef.playbackRate - desired.rate) > 0.001) {
                audioRef.playbackRate = desired.rate;
              }
              audioRef.currentTime = Math.min(
                desired.targetSourceSec,
                Number.isFinite(audioRef.duration) && audioRef.duration > 0.05
                  ? Math.max(0, audioRef.duration - 0.02)
                  : desired.targetSourceSec
              );
            } catch {
              // Ignore transient seek errors
            }
            if (audioRef.paused && !this.pendingPlayElements.has(audioRef)) {
              this.pendingPlayElements.add(audioRef);
              const pp = audioRef.play();
              if (pp && typeof pp.then === 'function') {
                pp.catch(() => {}).finally(() => {
                  this.pendingPlayElements.delete(audioRef);
                });
              } else {
                this.pendingPlayElements.delete(audioRef);
              }
            }
          };
          audioRef.addEventListener('loadedmetadata', onMetadata, { once: true });
        }
        continue;
      }
      const seekTolerance = audio.paused
        ? PAUSED_SEEK_TOLERANCE_SEC
        : SEEK_DRIFT_TOLERANCE_SEC;
      if (Math.abs(audio.currentTime - targetSourceSec) > seekTolerance) {
        try {
          if (audio.readyState >= 1) {
            audio.currentTime = Math.min(
              targetSourceSec,
              Number.isFinite(audio.duration) && audio.duration > 0.05
                ? Math.max(0, audio.duration - 0.02)
                : targetSourceSec
            );
          } else {
            audio.currentTime = targetSourceSec;
          }
        } catch {
          // Ignore transient InvalidStateError while browser buffers metadata
        }
      }

      if (audio.paused && !this.pendingPlayElements.has(audio)) {
        const audioRef = audio;
        this.pendingPlayElements.add(audioRef);
        const playPromise = audioRef.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .catch(() => {
              // Ignore browser autoplay or rapid pause/seek AbortError
            })
            .finally(() => {
              this.pendingPlayElements.delete(audioRef);
            });
        } else {
          this.pendingPlayElements.delete(audioRef);
        }
      }
    }
  }

  private clearTrackMap(elementMap: Map<string, HTMLAudioElement>): void {
    for (const audio of elementMap.values()) {
      this.teardownAudioElement(audio);
    }
    elementMap.clear();
  }

  private teardownAudioElement(audio: HTMLAudioElement): void {
    try {
      audio.pause();
      audio.removeAttribute('src');
      delete audio.dataset.sourceUrl;
      audio.load();
    } catch {
      // Ignore detach errors
    }
  }
}
