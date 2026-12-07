/**
 * 0KB 절차적 효과음. 오디오 파일 없이 Web Audio 오실레이터만으로 타격음을 합성한다.
 * AudioContext는 첫 사용자 제스처에서 생성되고, 음소거 상태는 localStorage에 유지된다.
 */

export type SfxName =
  | "tick"
  | "beat"
  | "click"
  | "lock"
  | "buy"
  | "sell"
  | "pass"
  | "reveal"
  | "stamp"
  | "tier"
  | "combo"
  | "critical";

const SOUND_KEY = "timing-drill:v1:sound";

let enabled = true;
let context: AudioContext | null = null;

export function readSoundPreference(): boolean {
  try {
    const saved = window.localStorage.getItem(SOUND_KEY);
    return saved === null ? true : saved === "1";
  } catch {
    return true;
  }
}

export function setSfxEnabled(next: boolean): void {
  enabled = next;
  try {
    window.localStorage.setItem(SOUND_KEY, next ? "1" : "0");
  } catch {
    // 스토리지가 막힌 환경이라도 세션 중에는 소리 상태를 유지한다.
  }
  // AudioContext는 실제 소리를 낼 때(사용자 제스처) 만든다.
}

export function isSfxEnabled(): boolean {
  return enabled;
}

function ensureContext(): AudioContext | null {
  if (!enabled || typeof window === "undefined") return null;
  if (!context) {
    try {
      context = new AudioContext();
    } catch {
      return null;
    }
  }
  if (context.state === "suspended") void context.resume().catch(() => {});
  return context;
}

interface ToneSpec {
  freq: number;
  to?: number;
  at?: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
}

function tone(spec: ToneSpec): void {
  const audio = ensureContext();
  if (!audio) return;
  const start = audio.currentTime + (spec.at ?? 0);
  const end = start + spec.duration;
  const oscillator = audio.createOscillator();
  const volume = audio.createGain();
  oscillator.type = spec.type ?? "sine";
  oscillator.frequency.setValueAtTime(Math.max(1, spec.freq), start);
  if (spec.to !== undefined) {
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, spec.to), end);
  }
  volume.gain.setValueAtTime(0.0001, start);
  volume.gain.exponentialRampToValueAtTime(Math.max(0.0002, spec.gain), start + 0.008);
  volume.gain.exponentialRampToValueAtTime(0.0001, end);
  oscillator.connect(volume).connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(end + 0.02);
}

/** variation: 콤보 연승처럼 같은音效을 점점 높게 올릴 때 쓰는 반음 단계. */
export function playSfx(name: SfxName, variation = 0): void {
  if (!enabled) return;
  switch (name) {
    case "tick":
      tone({ freq: 880, to: 640, duration: 0.045, gain: 0.016, type: "square" });
      break;
    case "beat":
      tone({ freq: 340, to: 280, duration: 0.05, gain: 0.01 });
      break;
    case "click":
      tone({ freq: 540, to: 420, duration: 0.05, gain: 0.022, type: "triangle" });
      break;
    case "lock":
      tone({ freq: 523, duration: 0.18, gain: 0.03, type: "triangle" });
      tone({ freq: 659, at: 0.035, duration: 0.18, gain: 0.028, type: "triangle" });
      tone({ freq: 784, at: 0.07, duration: 0.22, gain: 0.032, type: "triangle" });
      break;
    case "buy":
      tone({ freq: 420, to: 880, duration: 0.18, gain: 0.045, type: "sine" });
      tone({ freq: 660, at: 0.045, duration: 0.12, gain: 0.02, type: "triangle" });
      break;
    case "sell":
      tone({ freq: 720, to: 300, duration: 0.22, gain: 0.045, type: "sine" });
      break;
    case "pass":
      tone({ freq: 420, to: 380, duration: 0.12, gain: 0.02, type: "triangle" });
      break;
    case "reveal":
      tone({ freq: 110, to: 620, duration: 0.55, gain: 0.018, type: "sawtooth" });
      tone({ freq: 1320, at: 0.12, duration: 0.08, gain: 0.012, type: "square" });
      break;
    case "stamp":
      tone({ freq: 190, to: 70, duration: 0.18, gain: 0.055, type: "square" });
      tone({ freq: 940, duration: 0.06, gain: 0.018, type: "triangle" });
      break;
    case "tier":
      tone({ freq: 523, duration: 0.2, gain: 0.035, type: "triangle" });
      tone({ freq: 659, at: 0.1, duration: 0.2, gain: 0.035, type: "triangle" });
      tone({ freq: 784, at: 0.2, duration: 0.24, gain: 0.035, type: "triangle" });
      tone({ freq: 1047, at: 0.32, duration: 0.34, gain: 0.04, type: "triangle" });
      break;
    case "combo": {
      // 연승이 쌓일수록 피치를 살짝 올려 상승감을 준다.
      const lift = 1 + Math.max(0, Math.min(8, variation)) * 0.055;
      tone({ freq: 660 * lift, duration: 0.09, gain: 0.022, type: "triangle" });
      tone({ freq: 880 * lift, at: 0.05, duration: 0.1, gain: 0.022, type: "triangle" });
      tone({ freq: 1320 * lift, at: 0.1, duration: 0.16, gain: 0.026, type: "sine" });
      break;
    }
    case "critical":
      tone({ freq: 190, to: 64, duration: 0.32, gain: 0.055, type: "sawtooth" });
      tone({ freq: 1200, to: 420, duration: 0.16, gain: 0.018, type: "square" });
      tone({ freq: 1568, at: 0.08, duration: 0.3, gain: 0.02, type: "triangle" });
      break;
  }
}
