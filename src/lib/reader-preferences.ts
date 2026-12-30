export const readerPreferencesKey = 'rainy:reader-preferences:v1';

const choices = {
  size: ['default', 'small', 'large', 'largest'],
  leading: ['default', 'tight', 'loose'],
  measure: ['default', 'narrow', 'wide'],
  paper: ['default', 'warm', 'plain'],
};

type Preference = keyof typeof choices;
const fields = Object.keys(choices) as Preference[];
const defaults = { size: 'default', leading: 'default', measure: 'default', paper: 'default' };

export function decodeReaderPreferences(raw: string | null) {
  const result = { ...defaults };
  if (!raw || raw.length > 256) return result;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return result;
    for (const field of fields) {
      const option = value[field];
      if (typeof option === 'string' && choices[field].includes(option)) result[field] = option;
    }
  } catch { /* 保留各项默认设置 */ }
  return result;
}

function localPreferences() {
  try { return decodeReaderPreferences(localStorage.getItem(readerPreferencesKey)); }
  catch { return { ...defaults }; }
}

export function mountReaderPreferences(
  root: HTMLElement,
  signal: AbortSignal,
  preservePosition: (apply: () => void) => void,
) {
  const dialog = root.querySelector<HTMLDialogElement>('[data-reader-settings]')!;
  const opener = root.querySelector<HTMLButtonElement>('[data-reader-settings-open]')!;
  const exit = root.querySelector<HTMLButtonElement>('[data-reader-immerse-exit]')!;
  const enter = dialog.querySelector<HTMLButtonElement>('[data-reader-immerse]')!;
  const reset = dialog.querySelector<HTMLButtonElement>('[data-reader-settings-reset]')!;
  const status = dialog.querySelector<HTMLElement>('[data-reader-settings-status]')!;
  const selects = dialog.querySelectorAll<HTMLSelectElement>('select');
  let preferences = localPreferences();
  let immersed = false;

  function apply() {
    for (const select of selects) {
      const field = select.name as Preference;
      const value = preferences[field];
      select.value = value;
      if (value === 'default') root.removeAttribute('data-reader-' + field);
      else root.setAttribute('data-reader-' + field, value);
    }
  }

  function save(next: typeof defaults) {
    preferences = next;
    preservePosition(apply);
    status.textContent = '';
    try {
      if (fields.every(field => next[field] === 'default')) localStorage.removeItem(readerPreferencesKey);
      else localStorage.setItem(readerPreferencesKey, JSON.stringify(next));
    } catch { status.textContent = '设置已应用，浏览器无法保存'; }
  }

  function setImmersed(enabled: boolean) {
    preservePosition(() => {
      immersed = enabled;
      root.toggleAttribute('data-immersive', enabled);
    });
    exit.hidden = !enabled;
    enter.textContent = enabled ? '退出沉浸' : '进入沉浸';
    if (enabled) exit.focus({ preventScroll: true });
    else if (opener.getBoundingClientRect().bottom > 0) opener.focus({ preventScroll: true });
    else root.closest<HTMLElement>('#main')?.focus({ preventScroll: true });
  }

  apply();
  if (typeof dialog.showModal !== 'function') return;
  opener.hidden = false;
  opener.addEventListener('click', () => dialog.showModal(), { signal });
  reset.addEventListener('click', () => save({ ...defaults }), { signal });
  dialog.addEventListener('change', event => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement)) return;
    const field = select.name as Preference;
    save({ ...preferences, [field]: select.value });
  }, { signal });
  enter.addEventListener('click', () => {
    dialog.close();
    setImmersed(!immersed);
  }, { signal });
  exit.addEventListener('click', () => setImmersed(false), { signal });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !immersed || document.querySelector('dialog[open]')) return;
    if (root.querySelector('.reader-contents[open]')?.getClientRects().length) return;
    event.preventDefault();
    setImmersed(false);
  }, { signal });
  window.addEventListener('storage', event => {
    if (event.key !== null && event.key !== readerPreferencesKey) return;
    preferences = localPreferences();
    preservePosition(apply);
  }, { signal });
  signal.addEventListener('abort', () => {
    if (dialog.open) dialog.close();
  }, { once: true });
}
