export type AspectMode = '16:9' | '9:16' | '1:1';

export type ActiveTrack = 'video' | 'video2' | 'audio' | 'audio2';

export type V2LayoutMode = 'cutaway' | 'pip';

export type SeamTransitionType = 'none' | 'dissolve' | 'fade_black' | 'fade_white';

export type PipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export type CanvasFitMode = 'fit' | 'fill' | 'blur';

export type ColorLookPreset = 'none' | 'warm' | 'mono' | 'vivid' | 'cinematic';

export type CaptionStylePreset = 'pill' | 'outline' | 'minimal';

export interface PipPlacement {
  corner: PipCorner;
  scalePct: number;
  xPct?: number;
  yPct?: number;
}

export interface CaptionCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface VideoSegmentSpec {
  segmentId: string;
  title: string;
  color: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  sourceDurationSec: number;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  layoutMode?: V2LayoutMode;
  transitionIn?: SeamTransitionType;
  transitionDurationSec?: number;
  playbackRate?: number;
  panY?: number;
  zoom?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  colorLook?: ColorLookPreset;
  linkedAudioSegId?: string | null;
  thumbnails: string[];
}

export interface AudioSegmentSpec {
  segmentId: string;
  title: string;
  color: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  sourceDurationSec: number;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  volume: number;
  muted?: boolean;
  duckUnderA1?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  playbackRate?: number;
  waveformPeaks: number[];
}

export interface ExportTimelineEdl {
  aspectRatio: AspectMode;
  resolution: '1080p' | '4K';
  v2LayoutMode: V2LayoutMode;
  pipPlacement?: PipPlacement;
  v1Segments: Array<Omit<VideoSegmentSpec, 'thumbnails'>>;
  v2Segments: Array<Omit<VideoSegmentSpec, 'thumbnails'>>;
  a1Segments: Array<Omit<AudioSegmentSpec, 'waveformPeaks'>>;
  a2Segments: Array<Omit<AudioSegmentSpec, 'waveformPeaks'>>;
  burnCaptions: boolean;
  captions: CaptionCue[];
  canvasFitMode?: CanvasFitMode;
  captionStyle?: CaptionStylePreset;
  captionPosY?: number;
}
