import type { ReadingMark } from '../reading-log';

export type StartAt = 'first' | 'bay' | 'book';
export interface ShelfPrefs { start: StartAt; sound: boolean; lowPower: boolean }
const key = 'rainy:shelf-preferences:v1';
export function parsePrefs(raw: string | null): ShelfPrefs {
  try {
    const { start, sound, lowPower } = JSON.parse(raw || '{}');
    return { start: start === 'bay' || start === 'book' ? start : 'first', sound: sound === true, lowPower: lowPower === true };
  } catch { return { start: 'first', sound: false, lowPower: false }; }
}
export function recentBook(marks: ReadonlyMap<string,ReadingMark>, unfinished = false) {
  let latest = -1, id: string | undefined;
  for (const [name, mark] of marks) {
    if (unfinished && mark.percent === 100) continue;
    if (mark.at > latest) { latest = mark.at; id = name; }
  }
  return id;
}

export function shelfPreferences(root: HTMLElement, signal: AbortSignal, onQuality: (lowPower: boolean) => void) {
  let prefs = parsePrefs(null);
  try { prefs = parsePrefs(localStorage.getItem(key)); } catch { /* 禁用存储时仅本页生效。 */ }
  const panel = root.querySelector<HTMLDialogElement>('[data-shelf-prefs]')!;
  const sound = panel.querySelector<HTMLInputElement>('[data-paper-sound]')!;
  const power = panel.querySelector<HTMLInputElement>('[data-low-power]')!;
  const note = panel.querySelector<HTMLElement>('[role=status]')!;
  const radios = [...panel.querySelectorAll<HTMLInputElement>('[name=shelf-start]')];
  const open = root.querySelector<HTMLButtonElement>('[data-show-prefs]')!;
  open.onclick = () => panel.showModal();
  const apply = () => {
    for (const input of radios) input.checked = input.value === prefs.start;
    sound.checked = prefs.sound;
    power.checked = prefs.lowPower;
  };
  apply();
  let audio: AudioContext | undefined;
  const stop = () => {
    if (audio && audio.state !== 'closed') void audio.close().catch(() => {});
    audio = undefined;
  };
  // 从短噪声中滤出纸张摩擦声。只有主动开启且有用户手势时才申请音频设备。
  let lastSound = -Infinity;
  function rustle(back = false) {
    if (!prefs.sound || signal.aborted || performance.now() - lastSound < 140) return;
    if (!audio && navigator.userActivation && !navigator.userActivation.isActive) return;
    try {
      const ctx = audio ??= new AudioContext();
      if (ctx.state === 'suspended') {
        if (navigator.userActivation && !navigator.userActivation.isActive) return;
        void ctx.resume().catch(() => {});
      }
      const duration = back ? .14 : .22;
      const sample = ctx.createBuffer(1, Math.ceil(duration * ctx.sampleRate), ctx.sampleRate);
      const samples = sample.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      source.buffer = sample;
      filter.type = 'bandpass';
      filter.Q.value = .82;
      const t = ctx.currentTime;
      filter.frequency.setValueAtTime(back ? 1300 : 720, t);
      filter.frequency.linearRampToValueAtTime(back ? 690 : 1510, t + duration);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(.037, t + duration * .26);
      gain.gain.linearRampToValueAtTime(0, t + duration);
      source.connect(filter).connect(gain).connect(ctx.destination);
      source.start();
      lastSound = performance.now();
    } catch { note.textContent = '当前设备无法播放纸张声。'; }
  }
  panel.onchange = () => {
    const start = radios.find(r => r.checked)?.value as StartAt;
    const enable = !prefs.sound && sound.checked;
    const changed = power.checked !== prefs.lowPower;
    prefs = { start, sound: sound.checked, lowPower: power.checked };
    if (changed) onQuality(prefs.lowPower);
    try {
      localStorage.setItem(key, JSON.stringify(prefs));
      note.textContent = '已保存到本机';
    } catch { note.textContent = '无法保存，选择仅在当前页面生效。'; }
    if (enable) rustle();
    if (!prefs.sound) stop();
  };
  window.addEventListener('storage', e => {
    if (e.key !== null && e.key !== key) return;
    prefs = parsePrefs(e.newValue);
    onQuality(prefs.lowPower);
    if (!prefs.sound) stop();
    apply();
  }, { signal });
  signal.addEventListener('abort', () => {
    if (panel.open) panel.close();
    stop();
  });
  return { get start() { return prefs.start; }, get lowPower() { return prefs.lowPower; }, rustle };
}
