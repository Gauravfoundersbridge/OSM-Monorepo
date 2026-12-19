/**
 * Scan feedback (P6-FL-03, task.md §11 Principles): short beep for success, double beep for a
 * warning, long buzz for an error (the screen also turns red). Web Audio + Vibration API; both
 * are optional, so this never throws on devices without them.
 */
export type Feedback = 'success' | 'warning' | 'error';

let audio: AudioContext | null = null;
let muted = false;

export function setMuted(value: boolean): void {
  muted = value;
}

function context(): AudioContext | null {
  if (muted) return null;
  const Ctor =
    typeof window === 'undefined'
      ? undefined
      : (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) return null;
  try {
    audio ??= new Ctor();
    if (audio.state === 'suspended') void audio.resume();
    return audio;
  } catch {
    return null;
  }
}

function tone(
  ctx: AudioContext,
  startAt: number,
  ms: number,
  hz: number,
  type: OscillatorType,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = hz;
  gain.gain.value = 0.2;
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + startAt / 1000);
  osc.stop(ctx.currentTime + (startAt + ms) / 1000);
}

const PATTERNS: Record<
  Feedback,
  { tones: [number, number, number, OscillatorType][]; vibrate: number[] }
> = {
  success: { tones: [[0, 90, 1760, 'sine']], vibrate: [40] },
  warning: {
    tones: [
      [0, 90, 1200, 'square'],
      [160, 90, 1200, 'square'],
    ],
    vibrate: [60, 80, 60],
  },
  error: { tones: [[0, 600, 220, 'sawtooth']], vibrate: [500] },
};

export function signal(kind: Feedback): void {
  const pattern = PATTERNS[kind];
  try {
    const ctx = context();
    if (ctx) for (const [at, ms, hz, type] of pattern.tones) tone(ctx, at, ms, hz, type);
  } catch {
    /* no sound on this device */
  }
  try {
    if (!muted) navigator.vibrate?.(pattern.vibrate);
  } catch {
    /* no vibration on this device */
  }
}
