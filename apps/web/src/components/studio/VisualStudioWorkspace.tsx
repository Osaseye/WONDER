import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  SlidersHorizontal,
  Sparkle,
  DownloadSimple,
  Check,
  X,
  UserFocus,
  Person,
  Play,
  ArrowLeft,
  ArrowRight,
  Plus,
  Info,
  Broadcast,
  CircleNotch,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { StudioModalSheet } from '@/components/common/StudioOverlay';
import { downloadMediaFile, sanitizeDownloadFilename } from '@/lib/downloadMedia';
import { formatHumanMediaName } from '@/lib/mediaLabels';
import {
  submitVisualJob,
  type VisualTransferScope,
} from '@/lib/studioApi';
import type { VisualRender } from '@/data/studioVoices';
import { getVisualTokenCost } from '@/data/billingConfig';
import { uploadFileToR2, wonderApi } from '@/services/api';
import type { MediaOutputMetadata, OpenInCreateHandoff } from '@/lib/createTimelineTypes';
import { useJobRealtime } from '@/hooks/useJobRealtime';
import visualSourceFace from '@/assets/studio/visual-source-face.jpg';
import visualDrivingFace from '@/assets/studio/visual-driving-face.jpg';
import visualSourceBody from '@/assets/studio/visual-source-body.jpg';
import visualDrivingBody from '@/assets/studio/visual-driving-body.jpg';

const VERIFIED_VISUAL_RESOLUTIONS: ReadonlyArray<'720p' | '1080p' | '4K'> = ['720p'];

interface AngleSlotSpec {
  id: string;
  label: string;
  tip: string;
}

const FACE_ANGLE_SLOTS: AngleSlotSpec[] = [
  { id: 'left', label: 'Left 3/4', tip: 'Head turned ~35° left, same lighting' },
  { id: 'right', label: 'Right 3/4', tip: 'Head turned ~35° right, same lighting' },
  { id: 'speaking', label: 'Talking / Smile', tip: 'Mouth slightly open for better lip fidelity' },
];

const BODY_ANGLE_SLOTS: AngleSlotSpec[] = [
  { id: 'left45', label: 'Left 45° Body', tip: 'Full standing silhouette angled left' },
  { id: 'right45', label: 'Right 45° Body', tip: 'Full standing silhouette angled right' },
  { id: 'closeup', label: 'Face Close-Up', tip: 'Sharp close-up portrait for crisp facial detail' },
];

export interface BackgroundVisualRequest {
  scope: VisualTransferScope;
  resolution: '720p' | '1080p' | '4K';
  cost: number;
  title: string;
  drivingDurationSec: number;
  sourceAssetId: string | null;
  sourceUploadPromise: Promise<string | null> | null;
  extraAngleAssetIds: string[];
  extraAngleUploadPromises: Array<Promise<string | null>>;
  drivingAssetId: string | null;
  drivingUploadPromise: Promise<string | null> | null;
  sourcePreviewUrl: string;
  localDrivingVideoUrl: string | null;
  sourceImageName: string;
  extraReferenceImageNames: string[];
  drivingVideoName: string;
  identityPreservation: number;
  transferStrength: number;
  lipSyncLock: boolean;
  temporalConsistency: boolean;
}

function readOutputMeta(raw: unknown): MediaOutputMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawDur = obj.durationSec ?? obj.duration_sec;
  const durationSec =
    typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0
      ? Math.round(rawDur * 1000) / 1000
      : null;
  return {
    durationSec,
    width: typeof obj.width === 'number' && obj.width > 0 ? obj.width : null,
    height: typeof obj.height === 'number' && obj.height > 0 ? obj.height : null,
    fps: typeof obj.fps === 'number' && obj.fps > 0 ? obj.fps : null,
    sampleRate: typeof obj.sampleRate === 'number' && obj.sampleRate > 0 ? obj.sampleRate : null,
    hasAudio: typeof obj.hasAudio === 'boolean' ? obj.hasAudio : null,
    hasVideo: typeof obj.hasVideo === 'boolean' ? obj.hasVideo : null,
    codec: typeof obj.codec === 'string' && obj.codec ? obj.codec : null,
    actualSpeaker: typeof obj.actualSpeaker === 'string' ? obj.actualSpeaker : null,
    actualMode: typeof obj.actualMode === 'string' ? obj.actualMode : null,
    provider: typeof obj.provider === 'string' ? obj.provider : null,
    sizeBytes: typeof obj.sizeBytes === 'number' && obj.sizeBytes >= 0 ? obj.sizeBytes : null,
  };
}

interface VisualStudioWorkspaceProps {
  onVisualRendered?: (render: VisualRender) => void;
  onStartBackgroundVisual?: (request: BackgroundVisualRequest) => boolean;
  onOpenInCreate?: (handoff?: OpenInCreateHandoff) => void;
  onSpendTokens?: (cost: number, actionLabel: string) => boolean;
}

export const VisualStudioWorkspace: React.FC<VisualStudioWorkspaceProps> = ({
  onVisualRendered,
  onStartBackgroundVisual,
  onOpenInCreate,
  onSpendTokens,
}) => {
  const reduce = useReducedMotion();
  const [scope, setScope] = useState<VisualTransferScope>('face');

  // Primary source image & uploaded R2 asset IDs
  const [hasCustomSource, setHasCustomSource] = useState(false);
  const [sourcePreview, setSourcePreview] = useState<string>(visualSourceFace);
  const [sourceName, setSourceName] = useState<string>('Source_Face_Front.jpg');
  const [sourceAssetId, setSourceAssetId] = useState<string | null>(null);

  // Named multi-angle reference slots (Face or Body)
  const [angleUploads, setAngleUploads] = useState<
    Record<string, { name: string; preview: string; assetId?: string }>
  >({});
  const [activeAngleSlot, setActiveAngleSlot] = useState<string | null>(null);

  // Driving video
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string>('Original_Talking_Video.mp4');
  const [drivingDurationSec, setDrivingDurationSec] = useState<number>(10);
  const [drivingAssetId, setDrivingAssetId] = useState<string | null>(null);

  // Controls, Extra Angles & Walkthrough Guide
  const [controlsOpen, setControlsOpen] = useState(false);
  const [anglesOpen, setAnglesOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [tourStep, setTourStep] = useState<0 | 1 | 2>(() => {
    try {
      return window.localStorage.getItem('wonder_visual_tour_seen') ? 0 : 1;
    } catch {
      return 0;
    }
  });

  const dismissTour = () => {
    setTourStep(0);
    try {
      window.localStorage.setItem('wonder_visual_tour_seen', '1');
    } catch {
      // ignore storage errors
    }
  };
  const identityPreservation = 90;
  const transferStrength = 85;
  const lipSyncLock = true;
  const temporalConsistency = true;
  const [resolution, setResolution] = useState<'720p' | '1080p' | '4K'>('720p');

  // Render & Real-Time WebSocket GPU Progress
  const [rendering, setRendering] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [localProgress, setLocalProgress] = useState<number>(0);
  const [localStepMsg, setLocalStepMsg] = useState<string>('');
  const [outputFile, setOutputFile] = useState<string | null>(null);
  const [outputVideoUrl, setOutputVideoUrl] = useState<string | null>(null);
  const [outputJobId, setOutputJobId] = useState<string | null>(null);
  const [outputAssetId, setOutputAssetId] = useState<string | null>(null);
  const [outputR2Key, setOutputR2Key] = useState<string | null>(null);
  const [outputMetadata, setOutputMetadata] = useState<MediaOutputMetadata | null>(null);
  const [outputIsSamplePreview, setOutputIsSamplePreview] = useState(false);
  const [outputPreviewOpen, setOutputPreviewOpen] = useState(false);
  const [downloadingOutput, setDownloadingOutput] = useState(false);
  const refreshedOutputKeyRef = useRef<string | null>(null);

  const outputDurationSec =
    outputMetadata?.durationSec && outputMetadata.durationSec > 0
      ? outputMetadata.durationSec
      : null;

  const handleOpenRenderedInCreate = () => {
    setOutputPreviewOpen(false);
    if (outputAssetId && outputFile && !outputIsSamplePreview) {
      onOpenInCreate?.({
        handoffId: `vis-${outputAssetId}-${outputJobId ?? Date.now()}`,
        assetId: outputAssetId,
        kind: 'video',
        title: outputFile.replace(/\.mp4$/i, ''),
        durationSec: outputDurationSec,
        durationPending: outputDurationSec === null,
        r2Key: outputR2Key,
        outputMetadata,
      });
      return;
    }
    onOpenInCreate?.();
  };

  const handleOutputVideoError = () => {
    if (outputIsSamplePreview) return;
    const key = outputAssetId ?? outputJobId;
    if (!key || refreshedOutputKeyRef.current === key) return;
    refreshedOutputKeyRef.current = key;
    const refreshPromise = outputAssetId
      ? wonderApi
          .getAssetPlaybackUrl(outputAssetId)
          .then((r) => r.playbackUrl ?? r.downloadUrl ?? null)
      : outputJobId
        ? wonderApi.refreshJobMediaUrl(outputJobId).then((r) => r.url || null)
        : Promise.resolve(null);
    void refreshPromise
      .then((freshUrl) => {
        if (freshUrl) setOutputVideoUrl(freshUrl);
      })
      .catch(() => {});
  };

  const handleDownloadOutput = async () => {
    if (!outputVideoUrl || !outputFile || downloadingOutput) return;
    setDownloadingOutput(true);
    try {
      const filename = sanitizeDownloadFilename(outputFile, 'mp4');
      await downloadMediaFile(outputVideoUrl, filename);
      toast.success('Download started', { description: filename });
    } finally {
      setDownloadingOutput(false);
    }
  };

  const activeSourcePreview = hasCustomSource
    ? sourcePreview
    : scope === 'body'
      ? visualSourceBody
      : visualSourceFace;
  const activeSourceName = hasCustomSource
    ? sourceName
    : scope === 'body'
      ? 'Source_Body_Full.jpg'
      : 'Source_Face_Front.jpg';
  const activeDrivingPoster = scope === 'body' ? visualDrivingBody : visualDrivingFace;
  const activeVideoName = videoUrl
    ? videoName
    : scope === 'body'
      ? 'Driving_Body_Full.mp4'
      : 'Driving_Face_Talking.mp4';

  const liveJob = useJobRealtime(activeJobId, (finished) => {
    if (finished.status === 'completed') {
      const finishedExtra = finished as unknown as Record<string, unknown>;
      const meta = readOutputMeta(finishedExtra.outputMetadata ?? finishedExtra.output_metadata);
      const assetId =
        typeof (finishedExtra.outputAssetId ?? finishedExtra.output_asset_id) === 'string'
          ? String(finishedExtra.outputAssetId ?? finishedExtra.output_asset_id)
          : null;
      const r2Key =
        typeof (finishedExtra.outputR2Key ?? finishedExtra.output_r2_key) === 'string'
          ? String(finishedExtra.outputR2Key ?? finishedExtra.output_r2_key)
          : null;
      const measuredDuration = meta?.durationSec ?? null;
      const fileName = `WONDER_${scope === 'body' ? 'FullBody' : 'Face'}_${resolution}.mp4`;
      const finalUrl = finished.outputUrl ?? videoUrl;
      refreshedOutputKeyRef.current = null;
      setOutputFile(fileName);
      setOutputVideoUrl(finalUrl);
      setOutputJobId(finished.id);
      setOutputAssetId(assetId);
      setOutputR2Key(r2Key);
      setOutputMetadata(meta);
      setOutputIsSamplePreview(false);
      setOutputPreviewOpen(true);
      setRendering(false);
      setActiveJobId(null);
      onVisualRendered?.({
        id: finished.id,
        title: fileName.replace(/\.mp4$/, ''),
        scope,
        durationSec: measuredDuration,
        durationPending: measuredDuration === null,
        resolution,
        createdAt: 'Just now',
        thumbnailUrl: activeSourcePreview,
        videoUrl: finalUrl,
        r2Key,
        outputR2Key: r2Key,
        assetId,
        outputMetadata: meta,
      });
      toast.success('Video ready', {
        description: `${scope === 'body' ? 'Full-body' : 'Face'} transfer finished${
          meta?.width && meta?.height ? ` (${meta.width}×${meta.height})` : ''
        }.`,
      });
    } else if (finished.status === 'failed') {
      setRendering(false);
      setActiveJobId(null);
      toast.error('Video render failed (tokens refunded)', {
        description: finished.errorMessage ?? 'Please retry with clear lighting.',
      });
    }
  });

  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const angleInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const sourceUploadPromiseRef = useRef<Promise<string | null> | null>(null);
  const drivingUploadPromiseRef = useRef<Promise<string | null> | null>(null);
  const angleUploadPromisesRef = useRef<Record<string, Promise<string | null>>>({});
  const sourceBlobUrlRef = useRef<string | null>(null);
  const videoBlobUrlRef = useRef<string | null>(null);
  const angleBlobUrlsRef = useRef<Record<string, string>>({});

  const revokeBlobUrl = (url: string | null | undefined) => {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  };

  useEffect(() => {
    return () => {
      revokeBlobUrl(sourceBlobUrlRef.current);
      revokeBlobUrl(videoBlobUrlRef.current);
      Object.values(angleBlobUrlsRef.current).forEach((url) => revokeBlobUrl(url));
    };
  }, []);

  // Backup HTTP polling alongside Supabase Realtime WebSocket so GPU renders never stall on dropped WS frames
  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    const id = window.setInterval(async () => {
      try {
        const res = await wonderApi.getJob(activeJobId);
        if (cancelled) return;
        const job = res.job;
        const prog = job.progressPercent ?? job.progress_percent;
        const step = job.stepMessage ?? job.step_message;
        const outUrl = job.outputUrl ?? job.output_url ?? null;
        const errMsg = job.errorMessage ?? job.error_message;

        if (typeof prog === 'number') setLocalProgress(prog);
        if (step) setLocalStepMsg(step);

        if (job.status === 'completed') {
          window.clearInterval(id);
          const jobExtra = job as unknown as Record<string, unknown>;
          const meta = readOutputMeta(jobExtra.outputMetadata ?? jobExtra.output_metadata);
          const assetId =
            typeof (jobExtra.outputAssetId ?? jobExtra.output_asset_id) === 'string'
              ? String(jobExtra.outputAssetId ?? jobExtra.output_asset_id)
              : null;
          const r2Key =
            typeof (jobExtra.outputR2Key ?? jobExtra.output_r2_key) === 'string'
              ? String(jobExtra.outputR2Key ?? jobExtra.output_r2_key)
              : null;
          const measuredDuration = meta?.durationSec ?? null;
          const fileName = `WONDER_${scope === 'body' ? 'FullBody' : 'Face'}_${resolution}.mp4`;
          const finalUrl = outUrl ?? videoUrl;
          refreshedOutputKeyRef.current = null;
          setOutputFile(fileName);
          setOutputVideoUrl(finalUrl);
          setOutputJobId(job.id);
          setOutputAssetId(assetId);
          setOutputR2Key(r2Key);
          setOutputMetadata(meta);
          setOutputIsSamplePreview(false);
          setOutputPreviewOpen(true);
          setRendering(false);
          setActiveJobId(null);
          onVisualRendered?.({
            id: job.id,
            title: fileName.replace(/\.mp4$/, ''),
            scope,
            durationSec: measuredDuration,
            durationPending: measuredDuration === null,
            resolution,
            createdAt: 'Just now',
            thumbnailUrl: activeSourcePreview,
            videoUrl: finalUrl,
            r2Key,
            outputR2Key: r2Key,
            assetId,
            outputMetadata: meta,
          });
        } else if (job.status === 'failed') {
          window.clearInterval(id);
          setRendering(false);
          setActiveJobId(null);
          toast.error('Video render failed (tokens refunded)', {
            description: errMsg ?? 'Please retry with clear lighting.',
          });
        }
      } catch {
        // Keep waiting on transient poll errors
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [activeJobId, scope, resolution, videoUrl, activeSourcePreview, onVisualRendered]);

  const angleSlots = scope === 'body' ? BODY_ANGLE_SLOTS : FACE_ANGLE_SLOTS;
  const filledAngleCount = angleSlots.filter((s) => Boolean(angleUploads[s.id])).length;
  const totalAngles = 1 + filledAngleCount;

  const qualityLabel =
    totalAngles >= 4
      ? 'Studio-Grade 3D Lock'
      : totalAngles >= 2
        ? 'Strong Multi-Angle Lock'
        : 'Basic (Add angles for best realism)';

  const visualCost = getVisualTokenCost(scope, resolution);

  const handleSourceUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    revokeBlobUrl(sourceBlobUrlRef.current);
    sourceBlobUrlRef.current = objUrl;
    setHasCustomSource(true);
    setSourcePreview(objUrl);
    setSourceName(formatHumanMediaName(file.name, 'Source Photo'));
    setSourceAssetId(null);
    setOutputFile(null);
    setOutputPreviewOpen(false);

    const p = uploadFileToR2(file, { kind: 'image', originStudio: 'visual' })
      .then((asset) => {
        setSourceAssetId(asset.id);
        toast.success('Source photo uploaded');
        return asset.id;
      })
      .catch(() => {
        return null;
      });
    sourceUploadPromiseRef.current = p;
  };

  const handleAngleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeAngleSlot) return;
    const slotId = activeAngleSlot;
    const preview = URL.createObjectURL(file);
    revokeBlobUrl(angleBlobUrlsRef.current[slotId]);
    angleBlobUrlsRef.current[slotId] = preview;

    setAngleUploads((prev) => ({
      ...prev,
      [slotId]: { name: formatHumanMediaName(file.name, 'Angle Photo'), preview },
    }));
    e.target.value = '';

    const anglePromise = uploadFileToR2(file, { kind: 'image', originStudio: 'visual' })
      .then((asset) => {
        setAngleUploads((prev) => ({
          ...prev,
          [slotId]: {
            name: formatHumanMediaName(file.name, 'Angle Photo'),
            preview,
            assetId: asset.id,
          },
        }));
        return asset.id;
      })
      .catch(() => null);
    angleUploadPromisesRef.current[slotId] = anglePromise;
  };

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    revokeBlobUrl(videoBlobUrlRef.current);
    videoBlobUrlRef.current = objUrl;
    setVideoUrl(objUrl);
    setVideoName(formatHumanMediaName(file.name, 'Driving Video'));
    setDrivingAssetId(null);
    setOutputFile(null);
    setOutputPreviewOpen(false);

    // Probe real video duration for accurate ETA countdown in Library (worker processes up to 16s)
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.src = objUrl;
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration) && probe.duration > 0.5) {
        const rawSec = Math.round(probe.duration);
        setDrivingDurationSec(Math.min(16, rawSec));
        if (rawSec > 16) {
          toast('Video exceeds 16s limit', {
            description: 'The first 16 seconds will be rendered on GPU.',
          });
        }
      }
      probe.src = '';
    };

    const p = uploadFileToR2(file, { kind: 'video', originStudio: 'visual' })
      .then((asset) => {
        setDrivingAssetId(asset.id);
        toast.success('Driving video uploaded');
        return asset.id;
      })
      .catch((err) => {
        toast.error('Driving video upload failed', {
          description: err instanceof Error ? err.message : 'Please try uploading again.',
        });
        return null;
      });
    drivingUploadPromiseRef.current = p;
  };

  const resolutionVerified = VERIFIED_VISUAL_RESOLUTIONS.includes(resolution);
  const canGenerate = hasCustomSource && Boolean(videoUrl) && !rendering && resolutionVerified;

  const handleGenerateVideo = async () => {
    if (!resolutionVerified) {
      toast.error('Resolution tier unavailable', {
        description:
          'Paid Visual generation is paused until a verified output tier matches Wan 2.2-Animate-14B (max 720p native). No tokens were charged.',
      });
      return;
    }
    if (!hasCustomSource || !videoUrl) {
      toast('Upload both assets first', {
        description: 'Add a source photo and a driving video before generating.',
      });
      return;
    }
    setControlsOpen(false);

    if (onStartBackgroundVisual) {
      const extraIds = angleSlots
        .map((s) => angleUploads[s.id]?.assetId)
        .filter((id): id is string => Boolean(id));
      const pendingAnglePromises = angleSlots
        .filter((s) => Boolean(angleUploads[s.id]) && !angleUploads[s.id]?.assetId)
        .map((s) => angleUploadPromisesRef.current[s.id])
        .filter((p): p is Promise<string | null> => Boolean(p));

      const started = onStartBackgroundVisual({
        scope,
        resolution,
        cost: visualCost,
        title: `WONDER_${scope === 'body' ? 'FullBody' : 'Face'}_${resolution}`,
        drivingDurationSec,
        sourceAssetId,
        sourceUploadPromise: sourceUploadPromiseRef.current,
        extraAngleAssetIds: extraIds,
        extraAngleUploadPromises: pendingAnglePromises,
        drivingAssetId,
        drivingUploadPromise: drivingUploadPromiseRef.current,
        sourcePreviewUrl: activeSourcePreview,
        localDrivingVideoUrl: videoUrl,
        sourceImageName: activeSourceName,
        extraReferenceImageNames: angleSlots
          .map((s) => angleUploads[s.id]?.name)
          .filter((n): n is string => Boolean(n)),
        drivingVideoName: activeVideoName,
        identityPreservation,
        transferStrength,
        lipSyncLock,
        temporalConsistency,
      });

      if (started) {
        // Clear uploaded media immediately so users cannot accidentally submit the same job twice
        revokeBlobUrl(videoBlobUrlRef.current);
        videoBlobUrlRef.current = null;
        Object.values(angleBlobUrlsRef.current).forEach((url) => revokeBlobUrl(url));
        angleBlobUrlsRef.current = {};
        // Detach sourceBlobUrlRef without revoking while background render uses it as thumbnail
        sourceBlobUrlRef.current = null;
        setHasCustomSource(false);
        setSourcePreview(scope === 'body' ? visualSourceBody : visualSourceFace);
        setSourceName(scope === 'body' ? 'Source_Body_Full.jpg' : 'Source_Face_Front.jpg');
        setSourceAssetId(null);
        setAngleUploads({});
        setVideoUrl(null);
        setVideoName(scope === 'body' ? 'Driving_Body_Full.mp4' : 'Driving_Face_Talking.mp4');
        setDrivingAssetId(null);
        setDrivingDurationSec(10);
        setOutputFile(null);
        setOutputVideoUrl(null);
        setOutputPreviewOpen(false);
        sourceUploadPromiseRef.current = null;
        drivingUploadPromiseRef.current = null;
        angleUploadPromisesRef.current = {};
        if (sourceInputRef.current) sourceInputRef.current.value = '';
        if (angleInputRef.current) angleInputRef.current.value = '';
        if (videoInputRef.current) videoInputRef.current.value = '';
      }
      return;
    }

    setRendering(true);
    setOutputFile(null);
    setOutputIsSamplePreview(false);
    setOutputPreviewOpen(false);
    setLocalProgress(10);
    setLocalStepMsg('Preparing source photo & driving video...');

    let resolvedSourceId = sourceAssetId;
    let resolvedDrivingId = drivingAssetId;

    if (!resolvedSourceId && sourceUploadPromiseRef.current) {
      setLocalStepMsg('Uploading source photo...');
      resolvedSourceId = await sourceUploadPromiseRef.current;
    }
    if (!resolvedDrivingId && drivingUploadPromiseRef.current) {
      setLocalStepMsg('Uploading driving video...');
      resolvedDrivingId = await drivingUploadPromiseRef.current;
    }

    if (!resolvedSourceId || !resolvedDrivingId) {
      setRendering(false);
      toast.error('Upload incomplete', {
        description:
          'Please wait for both your source photo and driving video to finish uploading before generating. No tokens were charged.',
      });
      return;
    }

    if (
      onSpendTokens &&
      !onSpendTokens(
        visualCost,
        `${scope === 'body' ? 'Full-Body' : 'Face'} Transfer (${resolution})`
      )
    ) {
      setRendering(false);
      return;
    }

    setLocalProgress(18);
    setLocalStepMsg('Preparing visual transfer...');

    // Dispatch real Modal GPU job + subscribe via Supabase Realtime WebSockets
    try {
      const extraIds = angleSlots
        .map((s) => angleUploads[s.id]?.assetId)
        .filter((id): id is string => Boolean(id));

      const { job } = await wonderApi.requestVisualGenerate({
        scope,
        sourceAssetIds: [resolvedSourceId, ...extraIds],
        drivingVideoAssetId: resolvedDrivingId,
        resolution,
      });
      setActiveJobId(job.id);
      return;
    } catch (err) {
      setRendering(false);
      toast.error('Visual generation failed', {
        description: err instanceof Error ? err.message : 'Unable to start video render.',
      });
      return;
    }
  };

  const handleRunSamplePreview = async () => {
    setControlsOpen(false);
    setRendering(true);
    setOutputFile(null);
    setOutputIsSamplePreview(true);
    setOutputPreviewOpen(false);
    setLocalProgress(45);
    setLocalStepMsg('Opening sample preview (not a GPU render)...');
    try {
      const result = await submitVisualJob({
        scope,
        sourceImageName: activeSourceName,
        extraReferenceImageNames: angleSlots
          .map((s) => angleUploads[s.id]?.name)
          .filter((n): n is string => Boolean(n)),
        drivingVideoName: activeVideoName,
        identityPreservation,
        motionOrExpressionTransfer: transferStrength,
        lipSyncLock,
        temporalConsistency,
        resolution,
      });
      setLocalProgress(100);
      setOutputFile(`SamplePreview_${result.outputFileName}`);
      setOutputVideoUrl(null);
      setOutputIsSamplePreview(true);
      setOutputPreviewOpen(true);
      toast('Sample preview only', {
        description: 'Built-in sample preview — no GPU render ran and no tokens were charged.',
      });
    } finally {
      setRendering(false);
    }
  };

  const displayProgress = liveJob?.progressPercent ?? localProgress;
  const displayStepMessage = liveJob?.stepMessage ?? localStepMsg;

  return (
    <div className="flex-1 min-h-0 flex flex-col justify-between font-display">
      {/* Hidden File Inputs */}
      <input
        ref={sourceInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleSourceUpload}
      />
      <input
        ref={angleInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleAngleUpload}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleVideoUpload}
      />

      <AnimatePresence mode="wait" initial={false}>
        {outputPreviewOpen && outputFile ? (
          /* FULL IN-PAGE VIDEO PLAYBACK STAGE (Clears everything else on the same page + Back button) */
          <motion.div
            key="visual-playback-stage"
            initial={reduce ? { opacity: 1 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 1 } : { opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="flex-1 min-h-0 flex flex-col justify-between gap-4 py-1 overflow-y-auto no-scrollbar"
          >
            {/* Top Bar with Back Button */}
            <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-line shrink-0">
              <button
                type="button"
                onClick={() => setOutputPreviewOpen(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-semibold text-ink transition-colors tactile-press shrink-0"
              >
                <ArrowLeft weight="bold" className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>

              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs sm:text-sm font-semibold text-ink truncate">
                  {outputFile}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] px-2.5 py-0.5 rounded-full bg-canvas-recessed border border-line text-ink shrink-0">
                  {outputIsSamplePreview
                    ? 'Sample Preview · Not a render'
                    : `${scope === 'body' ? 'Full Body' : 'Face Only'} · ${
                        outputMetadata?.width && outputMetadata?.height
                          ? `${outputMetadata.width}×${outputMetadata.height}`
                          : resolution
                      } · ${outputDurationSec !== null ? `${outputDurationSec.toFixed(1)}s` : 'Pending'}`}
                </span>
              </div>
            </div>

            {/* Clean Centered In-Page Video Stage */}
            <div className="my-auto w-full flex flex-col items-center justify-center py-2">
              {outputVideoUrl && !outputIsSamplePreview ? (
                <video
                  controls
                  autoPlay
                  playsInline
                  src={outputVideoUrl}
                  onError={handleOutputVideoError}
                  className="w-full max-h-[62dvh] aspect-video rounded-2xl bg-black border border-line shadow-studio-lg object-contain"
                />
              ) : (
                <div className="w-full max-w-2xl aspect-video rounded-2xl border border-line bg-canvas-recessed/50 flex flex-col items-center justify-center px-6 text-center space-y-2.5">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] px-2.5 py-1 rounded-full bg-white border border-line text-ink-secondary">
                    Sample Preview · Simulated Only
                  </span>
                  <p className="text-sm sm:text-base font-semibold text-ink">
                    This is a sample preview, not a real GPU render
                  </p>
                  <p className="text-xs sm:text-sm text-ink-secondary max-w-md leading-relaxed">
                    No video was generated and no tokens were charged. Upload your own{' '}
                    <span className="font-semibold text-ink">
                      Source {scope === 'body' ? 'Body' : 'Face'} Photo
                    </span>{' '}
                    and <span className="font-semibold text-ink">Driving Video</span> once a verified output tier is enabled.
                  </p>
                </div>
              )}
            </div>

            {/* Bottom Action Bar */}
            <div className="pt-3.5 border-t border-line flex flex-wrap items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setOutputPreviewOpen(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-medium text-ink transition-colors"
              >
                <ArrowLeft weight="bold" className="w-3.5 h-3.5" />
                <span>Back to Visual Studio</span>
              </button>

              <div className="flex items-center gap-2">
                {outputVideoUrl && !outputIsSamplePreview && (
                  <button
                    type="button"
                    disabled={downloadingOutput}
                    onClick={() => void handleDownloadOutput()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors tactile-press"
                  >
                    {downloadingOutput ? (
                      <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <DownloadSimple weight="bold" className="w-3.5 h-3.5" />
                    )}
                    <span>{downloadingOutput ? 'Downloading…' : 'Download MP4'}</span>
                  </button>
                )}

                {onOpenInCreate && (
                  <button
                    type="button"
                    onClick={handleOpenRenderedInCreate}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-semibold text-ink transition-colors"
                  >
                    <span>Edit in Create</span>
                    <ArrowRight weight="bold" className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="visual-editor-stage"
            initial={reduce ? { opacity: 1 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 1 } : { opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="flex-1 min-h-0 flex flex-col justify-between"
          >
      {/* Header Row with Face Only / Full Body Scope Switcher + Quiet Guide Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-line shrink-0">
        <div
          role="tablist"
          aria-label="Visual transfer scope"
          className="inline-flex items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'face'}
            onClick={() => {
              setScope('face');
              setOutputFile(null);
            }}
            className={`relative inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              scope === 'face'
                ? 'text-white'
                : 'text-ink-secondary hover:text-ink hover:bg-canvas-recessed'
            }`}
          >
            {scope === 'face' && (
              <motion.span
                layoutId="visual-scope-pill"
                transition={{ duration: reduce ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="absolute inset-0 rounded-full bg-ink"
              />
            )}
            <UserFocus weight="bold" className="relative z-10 w-3.5 h-3.5" />
            <span className="relative z-10">Face Only</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={scope === 'body'}
            onClick={() => {
              setScope('body');
              setOutputFile(null);
            }}
            className={`relative inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              scope === 'body'
                ? 'text-white'
                : 'text-ink-secondary hover:text-ink hover:bg-canvas-recessed'
            }`}
          >
            {scope === 'body' && (
              <motion.span
                layoutId="visual-scope-pill"
                transition={{ duration: reduce ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="absolute inset-0 rounded-full bg-ink"
              />
            )}
            <Person weight="bold" className="relative z-10 w-3.5 h-3.5" />
            <span className="relative z-10">Full Body</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line hover:border-ink text-xs font-medium text-ink-secondary hover:text-ink transition-colors"
        >
          <Info weight="bold" className="w-3.5 h-3.5" />
          <span>Guide</span>
        </button>
      </div>

      {/* Spacious Two-Card Visual Stage (Scrollable on compact viewports so nothing ever clips) */}
      <div className="flex-1 min-h-0 flex flex-col py-3 sm:py-5 overflow-y-auto no-scrollbar">
        <div className="my-auto w-full">
        <div className="grid grid-cols-1 md:grid-cols-11 gap-5 sm:gap-7 items-start">
          {/* Card 01 · Source Face / Body */}
          <div className="md:col-span-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-sm font-semibold tracking-[-0.015em] text-ink">
                {scope === 'body' ? 'Source Body' : 'Source Face'}
              </span>
              <span className="text-xs text-ink-muted truncate max-w-[55%]">
                {activeSourceName}
              </span>
            </div>

            <button
              type="button"
              data-wonder-target="visual-face-input"
              onClick={() => sourceInputRef.current?.click()}
              className={`group relative w-full h-[230px] sm:h-[280px] rounded-2xl border bg-canvas-recessed overflow-hidden transition-all flex items-center justify-center ${
                tourStep === 1
                  ? 'border-ink ring-2 ring-ink/15 shadow-studio'
                  : 'border-line hover:border-ink'
              }`}
            >
              <img
                src={activeSourcePreview}
                alt={
                  scope === 'body'
                    ? 'Source full-body front photo'
                    : 'Source front-facing portrait'
                }
                className={`w-full h-full ${
                  hasCustomSource ? 'object-contain' : 'object-cover object-center'
                }`}
              />
              {!hasCustomSource && (
                <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-white/95 border border-line text-[10px] font-mono uppercase tracking-[0.12em] text-ink-secondary pointer-events-none">
                  Sample Preview
                </span>
              )}
              <span className="opacity-0 group-hover:opacity-100 transition-opacity absolute inset-x-0 bottom-3 flex justify-center pointer-events-none">
                <span className="px-3 py-1 rounded-full bg-white/95 backdrop-blur-md border border-black/[0.08] text-xs font-medium text-ink shadow-sm">
                  {hasCustomSource ? 'Change photo' : 'Upload photo'}
                </span>
              </span>
            </button>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setAnglesOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line hover:border-ink bg-white text-xs font-medium text-ink-secondary hover:text-ink transition-colors"
              >
                {totalAngles > 1 ? (
                  <Check weight="bold" className="w-3.5 h-3.5 text-ink" />
                ) : (
                  <Plus weight="bold" className="w-3.5 h-3.5 text-ink" />
                )}
                <span>Add extra angles ({totalAngles}/4)</span>
              </button>
              <span className="text-xs text-ink-muted hidden sm:inline">
                {totalAngles >= 4 ? 'Studio-grade lock' : 'Optional'}
              </span>
            </div>

            {/* First-visit WONDER AI Walkthrough — Step 1 */}
            {tourStep === 1 && (
              <div className="p-3.5 rounded-2xl border border-line-strong bg-white/95 backdrop-blur-md shadow-studio space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Sparkle weight="fill" className="w-3.5 h-3.5 text-ink" />
                    <span>WONDER AI · Step 1 of 2</span>
                  </span>
                  <button
                    type="button"
                    onClick={dismissTour}
                    className="text-xs text-ink-muted hover:text-ink"
                  >
                    Skip
                  </button>
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  {scope === 'body'
                    ? 'Start with a sharp head-to-toe front photo. Tap "Add extra angles" if you want 45° turns and a close-up face for tighter realism.'
                    : 'Drop a clear front portrait with even lighting and open eyes. Add extra 3/4 angles anytime for cleaner head turns.'}
                </p>
                <div className="flex items-center justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setTourStep(2)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ink text-white text-xs font-medium hover:bg-accent-hover transition-colors"
                  >
                    <span>Next</span>
                    <ArrowRight weight="bold" className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Center Flow Indicator */}
          <div className="hidden md:flex md:col-span-1 flex-col items-center justify-center text-ink-muted pt-32">
            <ArrowRight weight="bold" className="w-4 h-4 text-ink/70" />
          </div>

          {/* Card 02 · Driving Video */}
          <div className="md:col-span-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-sm font-semibold tracking-[-0.015em] text-ink">
                Driving Video
              </span>
              <span className="text-xs text-ink-muted truncate max-w-[55%]">
                {activeVideoName}
              </span>
            </div>

            <div
              className={`relative w-full h-[230px] sm:h-[280px] rounded-2xl border bg-canvas-recessed overflow-hidden transition-all flex items-center justify-center ${
                tourStep === 2
                  ? 'border-ink ring-2 ring-ink/15 shadow-studio'
                  : 'border-line hover:border-ink'
              }`}
            >
              {videoUrl ? (
                <video
                  src={videoUrl}
                  controls
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <button
                  type="button"
                  data-wonder-target="visual-video-input"
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full h-full relative flex items-center justify-center group"
                >
                  <img
                    src={activeDrivingPoster}
                    alt={
                      scope === 'body'
                        ? 'Full-body driving video preview frame'
                        : 'Talking-face driving video preview frame'
                    }
                    className="w-full h-full object-cover object-center opacity-95 group-hover:opacity-100 transition-opacity"
                  />
                  <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-white/95 border border-line text-[10px] font-mono uppercase tracking-[0.12em] text-ink-secondary pointer-events-none">
                    Sample Preview
                  </span>
                  <span className="absolute w-11 h-11 rounded-full bg-white/95 text-ink shadow-studio flex items-center justify-center">
                    <Play weight="fill" className="w-4 h-4 ml-0.5" />
                  </span>
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5 text-xs text-ink-muted">
              <span>5–15s MP4 or MOV · Steady, well-lit framing</span>
              {videoUrl && (
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="font-medium text-ink hover:underline shrink-0"
                >
                  Replace
                </button>
              )}
            </div>

            {/* First-visit WONDER AI Walkthrough — Step 2 */}
            {tourStep === 2 && (
              <div className="p-3.5 rounded-2xl border border-line-strong bg-white/95 backdrop-blur-md shadow-studio space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Sparkle weight="fill" className="w-3.5 h-3.5 text-ink" />
                    <span>WONDER AI · Step 2 of 2</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      dismissTour();
                      setGuideOpen(true);
                    }}
                    className="text-xs font-medium text-ink-secondary hover:text-ink"
                  >
                    Full guide
                  </button>
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  {scope === 'body'
                    ? 'Upload a steady video with your subject’s full body clearly visible in frame and smooth lighting.'
                    : 'Upload a well-lit talking video with clear eyes and lips. Your source face will mirror every expression.'}
                </p>
                <div className="flex items-center justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={dismissTour}
                    className="px-3.5 py-1 rounded-full bg-ink text-white text-xs font-medium hover:bg-accent-hover transition-colors"
                  >
                    Got it
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* LIVE SUPABASE REALTIME WEBSOCKET GPU PROGRESS BAR */}
        {rendering && (
          <div className="mt-5 p-3.5 rounded-2xl border border-ink/15 bg-canvas-recessed/70 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="inline-flex items-center gap-2 font-semibold text-ink min-w-0">
                <Broadcast weight="bold" className="w-3.5 h-3.5 shrink-0 animate-pulse" />
                <span className="truncate">{displayStepMessage}</span>
              </div>
              <span className="font-mono text-[11px] font-bold text-ink tabular-nums shrink-0">
                {displayProgress}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-line overflow-hidden">
              <div
                className="h-full bg-ink rounded-full transition-all duration-500"
                style={{ width: `${Math.max(8, displayProgress)}%` }}
              />
            </div>
          </div>
        )}

        {/* Rendered Output Strip */}
        {outputFile && !rendering && (
          <div className="mt-5 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-ink min-w-0">
              {outputIsSamplePreview ? (
                <Info weight="bold" className="w-4 h-4 shrink-0 text-ink-secondary" />
              ) : (
                <Check weight="bold" className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {outputIsSamplePreview ? `Sample preview: ${outputFile}` : `Rendered: ${outputFile}`}
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <button
                type="button"
                onClick={() => setOutputPreviewOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
              >
                <Play weight="fill" className="w-3 h-3" />
                <span>{outputIsSamplePreview ? 'View Preview' : 'Watch Video'}</span>
              </button>

              {outputVideoUrl && !outputIsSamplePreview && (
                <button
                  type="button"
                  disabled={downloadingOutput}
                  onClick={() => void handleDownloadOutput()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line-strong hover:border-ink disabled:opacity-60 text-xs font-semibold text-ink transition-colors"
                >
                  {downloadingOutput ? (
                    <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <DownloadSimple weight="bold" className="w-3.5 h-3.5" />
                  )}
                  <span>{downloadingOutput ? 'Downloading…' : 'Download'}</span>
                </button>
              )}

              {onOpenInCreate && !outputIsSamplePreview && (
                <button
                  type="button"
                  onClick={handleOpenRenderedInCreate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line hover:border-ink text-xs font-medium text-ink-secondary hover:text-ink transition-colors"
                >
                  <span>Edit in Create</span>
                  <ArrowRight weight="bold" className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}
        </div>
      </div>

      {/* Output Tier Status Notice */}
      {!resolutionVerified && (
        <div className="mb-3 px-3.5 py-2.5 rounded-2xl border border-line bg-canvas-recessed flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Info weight="bold" className="w-3.5 h-3.5 text-ink shrink-0" />
            <span className="leading-snug">
              Paid generation is paused: the active engine outputs up to <strong className="text-ink">720p native</strong> using your primary photo only. Verified 1080p &amp; 4K tiers are not enabled yet.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleRunSamplePreview()}
            className="text-xs font-semibold text-ink hover:underline whitespace-nowrap shrink-0"
          >
            Sample preview
          </button>
        </div>
      )}

      {/* Minimal Bottom Action Bar */}
      <div className="pt-3.5 border-t border-line flex items-center justify-between gap-3 shrink-0">
        <button
          type="button"
          data-wonder-target="visual-controls-btn"
          onClick={() => setControlsOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-medium text-ink transition-colors"
        >
          <SlidersHorizontal weight="bold" className="w-3.5 h-3.5" />
          <span>Controls · {resolution}</span>
        </button>

        <button
          type="button"
          data-wonder-target="visual-render-btn"
          disabled={!canGenerate}
          title={
            !resolutionVerified
              ? 'Paid generation is paused until a verified output tier matches the worker (max 720p native)'
              : !hasCustomSource || !videoUrl
                ? 'Upload both a source photo and a driving video to generate'
                : undefined
          }
          onClick={handleGenerateVideo}
          className="inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-ink text-white text-xs sm:text-sm font-semibold transition-colors tactile-press whitespace-nowrap"
        >
          <Sparkle weight="fill" className="w-4 h-4" />
          <span>
            {rendering
              ? scope === 'body'
                ? 'Transferring body...'
                : 'Transferring face...'
              : !resolutionVerified
                ? 'Tier Verification Pending'
                : !hasCustomSource || !videoUrl
                  ? 'Upload Photo & Video'
                  : `Generate Video · ${visualCost} tokens`}
          </span>
        </button>
      </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Extra Multi-Angle References Modal */}
      <StudioModalSheet
        open={anglesOpen}
        onClose={() => setAnglesOpen(false)}
        ariaLabel="Extra reference angles"
        maxWidthClass="sm:max-w-md"
        zIndexClass="z-40"
      >
        <div className="space-y-4 overflow-y-auto no-scrollbar">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-ink">
                  Extra Reference Angles ({totalAngles}/4)
                </h3>
                <p className="text-xs text-ink-secondary mt-0.5">{qualityLabel}</p>
              </div>
              <button
                type="button"
                onClick={() => setAnglesOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
              >
                <X weight="bold" className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              {angleSlots.map((slot) => {
                const uploaded = angleUploads[slot.id];
                return (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => {
                      setActiveAngleSlot(slot.id);
                      angleInputRef.current?.click();
                    }}
                    className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors ${
                      uploaded
                        ? 'border-ink bg-canvas-recessed/60'
                        : 'border-dashed border-line-strong hover:border-ink bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {uploaded ? (
                        <img
                          src={uploaded.preview}
                          alt={slot.label}
                          className="w-10 h-10 rounded-xl object-cover object-top shrink-0"
                        />
                      ) : (
                        <span className="w-10 h-10 rounded-xl border border-line bg-canvas-recessed/50 flex items-center justify-center shrink-0">
                          <Plus weight="bold" className="w-4 h-4 text-ink" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-ink truncate">
                          {slot.label}
                        </div>
                        <div className="text-xs text-ink-secondary truncate">
                          {slot.tip}
                        </div>
                      </div>
                    </div>

                    <span className="text-xs font-medium text-ink shrink-0">
                      {uploaded ? 'Replace' : 'Add'}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setAnglesOpen(false)}
              className="w-full py-2.5 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors"
            >
              Done
            </button>
        </div>
      </StudioModalSheet>

      {/* Capture Criteria Guide Modal */}
      <StudioModalSheet
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        ariaLabel="Capture criteria guide"
        maxWidthClass="sm:max-w-md"
        zIndexClass="z-40"
      >
        <div className="space-y-4 overflow-y-auto no-scrollbar">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">
                {scope === 'body'
                  ? 'Full-Body Capture Guide'
                  : 'Face Capture Guide'}
              </h3>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
              >
                <X weight="bold" className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-ink-secondary leading-relaxed">
              <div className="p-3.5 rounded-2xl border border-line space-y-1.5">
                <div className="font-semibold text-ink">
                  01 · Source Photos ({scope === 'body' ? 'Body + Angles' : 'Face + Angles'})
                </div>
                <ul className="space-y-1 list-disc pl-4">
                  {scope === 'body' ? (
                    <>
                      <li>Upload a sharp head-to-toe front photo against a clean background.</li>
                      <li>Add Left 45° and Right 45° angles so clothing &amp; shoulders reconstruct accurately during turns.</li>
                      <li>Add a Close-Up Face photo for crisp facial realism in full-body video renders.</li>
                    </>
                  ) : (
                    <>
                      <li>Upload a clear front-facing portrait with even lighting, eyes open, and no sunglasses.</li>
                      <li>Add Left 3/4 and Right 3/4 profiles so head turns never warp or lose likeness.</li>
                      <li>Add a Talking / Smile angle for natural teeth and lip movement during speech.</li>
                    </>
                  )}
                </ul>
              </div>

              <div className="p-3.5 rounded-2xl border border-line space-y-1.5">
                <div className="font-semibold text-ink">02 · Original Driving Video</div>
                <ul className="space-y-1 list-disc pl-4">
                  <li>Record in steady lighting without heavy motion blur.</li>
                  <li>
                    {scope === 'body'
                      ? 'Keep the speaker’s full body inside the frame from start to finish.'
                      : 'Keep the speaker’s face & mouth clearly visible for accurate facial expression transfer.'}
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setGuideOpen(false);
                  setTourStep(1);
                }}
                className="flex-1 py-2.5 rounded-full border border-line-strong hover:border-ink text-xs font-medium text-ink transition-colors"
              >
                Replay walkthrough
              </button>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="flex-1 py-2.5 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors"
              >
                Got it
              </button>
            </div>
        </div>
      </StudioModalSheet>

      {/* Visual Controls Popover / Mobile Bottom Sheet */}
      <StudioModalSheet
        open={controlsOpen}
        onClose={() => setControlsOpen(false)}
        ariaLabel="Visual transfer controls"
        maxWidthClass="sm:max-w-sm"
        zIndexClass="z-40"
      >
        <div className="space-y-5 overflow-y-auto no-scrollbar">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">
                {scope === 'body' ? 'Full-Body Transfer Controls' : 'Face Transfer Controls'}
              </h3>
              <button
                type="button"
                onClick={() => setControlsOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
              >
                <X weight="bold" className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-canvas-recessed border border-line space-y-2 text-xs text-ink-secondary">
                <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">
                  Active Engine · Wan 2.2-Animate-14B
                </div>
                <p className="leading-relaxed">
                  Both Face and Full-Body modes currently run full-character replacement with Relighting LoRA at 16 fps on H100 GPU (up to 16s, max native 720×1280 / 1280×720). Only your primary source photo is used during generation today.
                </p>
              </div>

              <div className="pt-1">
                <span className="block text-xs font-medium text-ink mb-2">
                  Output Resolution
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setResolution('720p')}
                    className={`py-2 px-3 rounded-full text-xs font-mono font-medium border transition-colors ${
                      resolution === '720p'
                        ? 'border-ink bg-ink text-white'
                        : 'border-line-strong bg-white text-ink hover:border-ink'
                    }`}
                  >
                    720p
                  </button>
                  <button
                    type="button"
                    disabled
                    title="1080p is unavailable for paid dispatch until verified (engine renders 720p native max)"
                    className="py-2 px-3 rounded-full text-xs font-mono font-medium border border-line bg-canvas-recessed text-ink-muted cursor-not-allowed"
                  >
                    1080p (Soon)
                  </button>
                  <button
                    type="button"
                    disabled
                    title="4K is unavailable for paid dispatch (engine renders 720p native max)"
                    className="py-2 px-3 rounded-full text-xs font-mono font-medium border border-line bg-canvas-recessed text-ink-muted cursor-not-allowed"
                  >
                    4K (Soon)
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-ink-muted leading-relaxed">
                  Active engine outputs verified 720p native (576×1024 / 1024×576 processing area). Higher tiers remain disabled until verified on real media so you are never charged for unverified output.
                </p>
              </div>
            </div>
        </div>
      </StudioModalSheet>
    </div>
  );
};
