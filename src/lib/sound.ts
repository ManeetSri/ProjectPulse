/**
 * Short, quiet tones for a few events, synthesised in the browser so there are no audio files
 * to download. Nothing can sound before the person has clicked or typed on the page.
 */
export type Sound = "success" | "complete" | "error" | "notify";
export type SoundPrefs = { actions: boolean; notifications: boolean };

export const SOUND_KEY = "pp-sound";
export const SOUND_DEFAULTS: SoundPrefs = { actions: true, notifications: true };
/** A repeat of the same sound inside this window is one event, not two. */
const REPEAT_MS = 1500;

/** Pitch in hertz, start and length in seconds. */
const TONES: Record<Sound, [number, number, number][]> = {
  success: [[660, 0, 0.09], [880, 0.08, 0.13]],
  complete: [[523, 0, 0.08], [659, 0.07, 0.08], [784, 0.14, 0.18]],
  error: [[233, 0, 0.12], [175, 0.11, 0.2]],
  notify: [[880, 0, 0.16], [1175, 0.1, 0.22]],
};

export function parseSoundPrefs(saved: string | null): SoundPrefs {
  try {
    return { ...SOUND_DEFAULTS, ...JSON.parse(saved ?? "{}") };
  } catch {
    return SOUND_DEFAULTS;
  }
}
const readSoundPrefs = () => { try { return parseSoundPrefs(localStorage.getItem(SOUND_KEY)); } catch { return SOUND_DEFAULTS; } };

export const shouldPlay = (sound: Sound, prefs: SoundPrefs, now: number, last: number) =>
  (sound === "notify" ? prefs.notifications : prefs.actions) && now - last >= REPEAT_MS;

let context: AudioContext | null = null;
const played: Partial<Record<Sound, number>> = {};

/** Call once. Audio is only created from inside a real click or key press, as browsers require. */
export function armSound() {
  const unlock = () => {
    try {
      context ??= new AudioContext();
      if (context.state === "suspended") void context.resume();
    } catch { /* no audio on this device */ }
  };
  window.addEventListener("pointerdown", unlock, { capture: true });
  window.addEventListener("keydown", unlock, { capture: true });
  return () => {
    window.removeEventListener("pointerdown", unlock, { capture: true });
    window.removeEventListener("keydown", unlock, { capture: true });
  };
}

export function play(sound: Sound) {
  if (!context || context.state !== "running") return;
  const now = Date.now();
  let last = played[sound] ?? 0;
  // Several open tabs hear about the same notification; one of them speaks.
  if (sound === "notify") { try { last = Math.max(last, Number(localStorage.getItem(`${SOUND_KEY}-notified`) ?? 0)); } catch { /* ignore */ } }
  if (!shouldPlay(sound, readSoundPrefs(), now, last)) return;
  played[sound] = now;
  if (sound === "notify") { try { localStorage.setItem(`${SOUND_KEY}-notified`, String(now)); } catch { /* ignore */ } }
  for (const [pitch, at, length] of TONES[sound]) {
    const oscillator = context.createOscillator(), gain = context.createGain(), start = context.currentTime + at;
    oscillator.type = sound === "error" ? "triangle" : "sine";
    oscillator.frequency.value = pitch;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.05, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + length + 0.02);
  }
}
