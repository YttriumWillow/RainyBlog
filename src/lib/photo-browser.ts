import { requestPhotoPage } from './photo-picker-client';

type Source = 'gallery' | 'uploads';
type View = 'all' | 'recent' | 'favorites';
type Preferences = { source: Source; view: View; category: string };

export const PHOTO_BATCH = 24;
const KEY = 'rainy-photo-picker-v1';
const defaultPreferences: Preferences = { source: 'gallery', view: 'all', category: '' };
const memory = new Map<string, string>();
const fingerprints = new Map<string, Promise<string>>();

export function readPreference(raw: string | null): Preferences {
  try {
    const value = JSON.parse(raw || '{}') as Partial<Preferences>;
    return {
      source: value.source === 'uploads' ? 'uploads' : 'gallery',
      view: value.view === 'recent' || value.view === 'favorites' ? value.view : 'all',
      category: typeof value.category === 'string' ? value.category.slice(0, 30) : '',
    };
  } catch { return { ...defaultPreferences }; }
}

function stored(key: string) {
  try { return memory.get(key) ?? localStorage.getItem(key); }
  catch { return memory.get(key) ?? null; }
}
function save(key: string, value: string) {
  memory.set(key, value);
  try { localStorage.setItem(key, value); } catch { /* 存储不可用时保留在内存中。 */ }
}
function readIds(key: string): string[] {
  try {
    const value: unknown = JSON.parse(stored(KEY + key) || '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)).slice(0, 200) : [];
  } catch { return []; }
}
async function fingerprint(src: string): Promise<string> {
  let result = fingerprints.get(src);
  if (!result) {
    result = (async () => {
      // 不将图片地址、标题或搜索词写入浏览器存储。非安全上下文仅在内存中使用地址。
      if (!globalThis.crypto?.subtle) return 'memory:' + src;
      try {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src));
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      } catch { return 'memory:' + src; }
    })();
    if (fingerprints.size > 20000) fingerprints.clear();
    fingerprints.set(src, result);
  }
  return result;
}
const temporaryIds = new Map<string, string[]>();
function ids(kind: 'recent' | 'favorites') {
  return [...(temporaryIds.get(kind) ?? []), ...readIds(':' + kind)].slice(0, 200);
}
function saveIds(kind: 'recent' | 'favorites', values: string[]) {
  temporaryIds.set(kind, values.filter(id => id.startsWith('memory:')));
  save(KEY + ':' + kind, JSON.stringify(values.filter(id => /^[a-f0-9]{64}$/.test(id)).slice(0, 200)));
}
async function recordUse(src: string) {
  const id = await fingerprint(src);
  saveIds('recent', [id, ...ids('recent').filter(item => item !== id)].slice(0, 100));
}
async function toggleFavorite(src: string) {
  const id = await fingerprint(src);
  const existing = ids('favorites');
  saveIds('favorites', existing.includes(id) ? existing.filter(item => item !== id) : [id, ...existing].slice(0, 200));
}
export function filterPhotos<T extends { label: string; src: string; category?: string }>(photos: T[], query: string, category = '') {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return photos.filter(photo => (!category || photo.category === category) &&
    words.every(word => [photo.label, photo.src, photo.category || ''].join(' ').toLocaleLowerCase().includes(word)));
}

/** 后台图片统一取小图，内置作品和旧上传图也无需下载原件。 */
export const adminThumbnail = (src: string, trashed = false) =>
  '/api/admin/media/?thumb=' + encodeURIComponent(src) + (trashed ? '&trashed=1' : '');

export function thumbnailTile(src: string, label: string, action: (tile: HTMLButtonElement) => void) {
  const tile = document.createElement('button');
  tile.className = 'photo-tile'; tile.type = 'button'; tile.title = label;
  tile.setAttribute('aria-label', label);
  const image = document.createElement('img');
  image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.referrerPolicy = 'no-referrer';
  image.src = adminThumbnail(src);
  image.onerror = () => { tile.disabled = true; image.alt = '无法加载'; };
  tile.append(image); tile.onclick = () => action(tile);
  return tile;
}


/** 封面、头图和正文共用。每次只读取一页，关闭时取消请求。 */
export function photoBrowser(dialog: HTMLDialogElement, current: () => string | undefined, pick: (src: string) => void) {
  const tiles = dialog.querySelector<HTMLElement>('[data-photo-tiles]')!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[data-source]')];
  const filter = dialog.querySelector<HTMLSelectElement>('[data-photo-category]')!;
  const search = dialog.querySelector<HTMLInputElement>('[data-photo-search]')!;
  const views = [...dialog.querySelectorAll<HTMLButtonElement>('[data-photo-view]')];
  const more = dialog.querySelector<HTMLButtonElement>('[data-photo-more]')!;
  const count = dialog.querySelector<HTMLElement>('[data-photo-count]')!;
  let preferences = readPreference(stored(KEY + ':preferences'));
  let controller: AbortController | undefined;
  let timer = 0, version = 0, next: number | null = null, revision = '';
  function persist() { save(KEY + ':preferences', JSON.stringify(preferences)); }
  function highlight() {
    const selected = current();
    for (const tile of tiles.querySelectorAll<HTMLElement>('[data-url]'))
      tile.setAttribute('aria-pressed', String(tile.dataset.url === selected));
  }
  function cellFor(src: string, label: string) {
    const cell = document.createElement('div');
    cell.className = 'photo-choice';
    const tile = thumbnailTile(src, label, () => { void recordUse(src); pick(src); });
    tile.dataset.url = src;
    const favorite = document.createElement('button');
    favorite.type = 'button'; favorite.className = 'photo-favorite';
    favorite.textContent = '☆'; favorite.setAttribute('aria-label', '收藏 ' + label);
    favorite.setAttribute('aria-pressed', 'false');
    const mark = (active: boolean) => {
      favorite.textContent = active ? '★' : '☆';
      favorite.setAttribute('aria-pressed', String(active));
      favorite.setAttribute('aria-label', (active ? '取消收藏 ' : '收藏 ') + label);
    };
    void fingerprint(src).then(id => { if (favorite.isConnected) mark(ids('favorites').includes(id)); });
    favorite.onclick = async () => {
      await toggleFavorite(src);
      mark(ids('favorites').includes(await fingerprint(src)));
      if (preferences.view === 'favorites') void load(true);
    };
    const caption = document.createElement('span');
    caption.className = 'photo-caption'; caption.textContent = label; caption.title = label;
    cell.append(tile, favorite, caption);
    return cell;
  }
  async function load(reset: boolean) {
    if (!reset && next === null) return;
    clearTimeout(timer);
    controller?.abort();
    const request = controller = new AbortController();
    const ticket = ++version;
    const offset = reset ? 0 : next!;
    if (reset) {
      next = null; revision = '';
      tiles.textContent = '正在读取…';
      count.textContent = '';
    }
    more.hidden = true;
    try {
      const page = await requestPhotoPage({
        source: preferences.source, q: search.value.trim().slice(0, 200),
        category: preferences.source === 'gallery' ? preferences.category : '',
        view: preferences.view,
        ids: preferences.view === 'all' ? undefined : ids(preferences.view),
        offset, limit: PHOTO_BATCH,
      }, request.signal);
      if (ticket !== version) return;
      if (!reset && revision !== page.revision) { void load(true); return; }
      if (preferences.source === 'gallery' && preferences.category && !page.categories.includes(preferences.category)) {
        preferences.category = ''; persist(); void load(true); return;
      }
      revision = page.revision;
      next = page.nextOffset;
      filter.replaceChildren(new Option('全部分类', ''), ...page.categories.map(name => new Option(name, name)));
      filter.value = preferences.source === 'gallery' ? preferences.category : '';
      filter.hidden = page.categories.length < 2;
      if (reset) tiles.replaceChildren();
      const fragment = document.createDocumentFragment();
      for (const { src, label } of page.items) fragment.append(cellFor(src, label));
      tiles.append(fragment);
      if (!page.total) tiles.textContent = '没有符合条件的图片';
      highlight();
      count.textContent = '显示 ' + Math.min(offset + page.items.length, page.total) + ' / ' + page.total + ' 张';
      more.hidden = next === null;
    } catch (error) {
      if (ticket !== version || request.signal.aborted) return;
      if (reset) tiles.textContent = (error as Error).message;
      else count.textContent = (error as Error).message;
      more.hidden = reset || next === null;
    }
  }
  async function show(tab?: Source) {
    preferences = readPreference(stored(KEY + ':preferences'));
    preferences.source = tab ?? preferences.source;
    persist();
    for (const t of tabs) t.setAttribute('aria-pressed', String(t.dataset.source === preferences.source));
    for (const view of views) view.setAttribute('aria-pressed', String(view.dataset.photoView === preferences.view));
    filter.hidden = true;
    filter.onchange = () => { preferences.category = filter.value; persist(); void load(true); };
    await load(true);
  }
  for (const tab of tabs) tab.onclick = () => void show(tab.dataset.source === 'uploads' ? 'uploads' : 'gallery');
  for (const view of views) view.onclick = () => {
    preferences.view = view.dataset.photoView as View;
    for (const button of views) button.setAttribute('aria-pressed', String(button === view));
    persist(); void load(true);
  };
  search.oninput = () => {
    controller?.abort(); version++; clearTimeout(timer);
    next = null; more.hidden = true;
    timer = window.setTimeout(() => void load(true), 200);
  };
  search.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); };
  more.onclick = () => void load(false);
  dialog.addEventListener('close', () => {
    version++; controller?.abort(); clearTimeout(timer);
    search.value = ''; filter.onchange = null; next = null;
    tiles.replaceChildren(); count.textContent = ''; more.hidden = true;
  });
  return { show, highlight, tiles };
}
