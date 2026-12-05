export interface VoiceControlRecommendation {
  id: string;
  label: string;
  tagline: string;
  speed: number;
  stability: number;
  expressiveness: number;
  explanation: string;
}

export const VOICE_CONTROL_PRESETS: VoiceControlRecommendation[] = [
  {
    id: 'exact-clone',
    label: 'Exact My Voice',
    tagline: 'Tightest lock to your real voice & accent',
    speed: 1.0,
    stability: 92,
    expressiveness: 45,
    explanation:
      'High Stability (92%) locks vocal timbre and Nigerian cadence closely to your sample without dramatic drift.',
  },
  {
    id: 'podcast',
    label: 'Podcast / Chat',
    tagline: 'Natural everyday studio conversation',
    speed: 1.0,
    stability: 80,
    expressiveness: 65,
    explanation:
      'Balanced Stability (80%) and Expressiveness (65%) at 1.00x pace for warm, natural podcast delivery.',
  },
  {
    id: 'energetic-ad',
    label: 'Hype / Ad / Skit',
    tagline: 'Punchy, upbeat social & promo energy',
    speed: 1.06,
    stability: 70,
    expressiveness: 88,
    explanation:
      'Slightly brisk 1.06x pace with high Expressiveness (88%) for TikTok/Reels ads, skits, and announcements.',
  },
  {
    id: 'storytelling',
    label: 'Calm Storytelling',
    tagline: 'Unhurried documentary & narration',
    speed: 0.94,
    stability: 88,
    expressiveness: 52,
    explanation:
      'Unhurried 0.94x tempo with steady 88% Stability for documentaries, audiobooks, and reflective narration.',
  },
];

/**
 * Infers optimal Speed, Stability, and Expressiveness settings from a plain-English
 * description of what the creator is recording.
 */
export function inferVoiceControlsFromPrompt(prompt: string): VoiceControlRecommendation {
  const q = prompt.toLowerCase();

  if (
    q.includes('exact') ||
    q.includes('like me') ||
    q.includes('my voice') ||
    q.includes('accurate') ||
    q.includes('clone') ||
    q.includes('same voice')
  ) {
    return VOICE_CONTROL_PRESETS[0];
  }

  if (
    q.includes('fast') ||
    q.includes('hype') ||
    q.includes('ad') ||
    q.includes('promo') ||
    q.includes('tiktok') ||
    q.includes('reel') ||
    q.includes('skit') ||
    q.includes('excited') ||
    q.includes('energetic') ||
    q.includes('upbeat')
  ) {
    return VOICE_CONTROL_PRESETS[2];
  }

  if (
    q.includes('slow') ||
    q.includes('calm') ||
    q.includes('story') ||
    q.includes('documentary') ||
    q.includes('audiobook') ||
    q.includes('sermon') ||
    q.includes('meditat') ||
    q.includes('serious') ||
    q.includes('narration')
  ) {
    return VOICE_CONTROL_PRESETS[3];
  }

  if (
    q.includes('podcast') ||
    q.includes('youtube') ||
    q.includes('chat') ||
    q.includes('conversat') ||
    q.includes('tutorial') ||
    q.includes('explainer')
  ) {
    return VOICE_CONTROL_PRESETS[1];
  }

  // Default helpful recommendation when general control help is requested
  return {
    ...VOICE_CONTROL_PRESETS[0],
    explanation:
      'Set to Exact My Voice (1.00x speed · 92% stability · 45% expressiveness) so TTS stays faithful to your real voice.',
  };
}
