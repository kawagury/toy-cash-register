/** Web Audio で合成するライセンス安全な効果音 */

let ctx: AudioContext | null = null;

function getCtx(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

export async function unlockAudio(): Promise<void> {
  const c = getCtx();
  if (c.state === "suspended") await c.resume();
}

function tone(
  freq: number,
  duration: number,
  type: OscillatorType,
  gain = 0.08,
  when = 0,
): void {
  const c = getCtx();
  const t0 = c.currentTime + when;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
  osc.connect(g);
  g.connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

export function playSuccess(): void {
  tone(660, 0.08, "sine", 0.07, 0);
  tone(880, 0.12, "sine", 0.06, 0.07);
}

export function playError(): void {
  tone(220, 0.18, "square", 0.05, 0);
  tone(180, 0.22, "square", 0.04, 0.1);
}

export function playCheckout(): void {
  tone(523, 0.1, "triangle", 0.06, 0);
  tone(659, 0.1, "triangle", 0.06, 0.1);
  tone(784, 0.18, "triangle", 0.07, 0.2);
}

/** セルフレジの店員呼出（耳につきやすい上昇トーン） */
export function playStaffCall(): void {
  tone(880, 0.11, "square", 0.055, 0);
  tone(1175, 0.11, "square", 0.055, 0.13);
  tone(1480, 0.16, "square", 0.06, 0.26);
  tone(1175, 0.12, "square", 0.045, 0.44);
}

export function speak(text: string, enabled: boolean): void {
  if (!enabled) return;
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ja-JP";
  u.rate = 1;
  window.speechSynthesis.speak(u);
}
