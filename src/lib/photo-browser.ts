import { allUploads, galleryPhotos } from './image-client';

type Source = 'gallery' | 'uploads';
type View = 'all' | 'recent' | 'favorites';
type Choice = { src: string; label: string; category?: string; featured?: boolean };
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

/** 封面、头图和正文共用。关闭窗口时丢弃过时请求，分批创建缩略图。 */
export function photoBrowser(dialog: HTMLDialogElement, current: () => string | undefined, pick: (src: string) => void) {
  const tiles = dialog.querySelector<HTMLElement>('[data-photo-tiles]')!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[data-source]')];
  const filter = dialog.querySelector<HTMLSelectElement>('[data-photo-category]')!;
  const search = dialog.querySelector<HTMLInputElement>('[data-photo-search]')!;
  const views = [...dialog.querySelectorAll<HTMLButtonElement>('[data-photo-view]')];
  const more = dialog.querySelector<HTMLButtonElement>('[data-photo-more]')!;
  const count = dialog.querySelector<HTMLElement>('[data-photo-count]')!;
  let preferences = readPreference(stored(KEY + ':preferences'));
  let version = 0, renderVersion = 0, visible = PHOTO_BATCH, loading = false;
  let photos: Choice[] = [];
  function persist() { save(KEY + ':preferences', JSON.stringify(preferences)); }
  function highlight() {
    const selected = current();
    for (const tile of tiles.querySelectorAll<HTMLElement>('[data-url]'))
      tile.setAttribute('aria-pressed', String(tile.dataset.url === selected));
  }
  async function render(reset = true) {
    if (loading) return;
    const ticket = ++renderVersion;
    if (reset) visible = PHOTO_BATCH;
    const matches = filterPhotos(photos, search.value, filter.value);
    let ordered = matches;
    if (preferences.view !== 'all') {
      const selectedIds = ids(preferences.view);
      const order = new Map(selectedIds.map((id, index) => [id, index]));
      if (!order.size) ordered = [];
      else {
        const indexed: { photo: Choice; rank: number }[] = [];
        // 避免为大量素材同时启动摘要计算。
        for (let offset = 0; offset < matches.length; offset += 128) {
          const batch = matches.slice(offset, offset + 128);
          const keys = await Promise.all(batch.map(photo => fingerprint(photo.src)));
          if (ticket !== renderVersion) return;
          batch.forEach((photo, i) => {
            const rank = order.get(keys[i]);
            if (rank !== undefined) indexed.push({ photo, rank });
          });
        }
        ordered = indexed.sort((a, b) => a.rank - b.rank).map(item => item.photo);
      }
    }
    if (ticket !== renderVersion) return;
    const fragment = document.createDocumentFragment();
    const existing = reset ? new Map<string, HTMLElement>() : new Map(
      [...tiles.querySelectorAll<HTMLElement>('.photo-choice')].map(cell =>
        [cell.querySelector<HTMLElement>('[data-url]')!.dataset.url!, cell] as const),
    );
    for (const { src, label } of ordered.slice(0, visible)) {
      const previous = existing.get(src);
      if (previous) { fragment.append(previous); continue; }
      const cell = document.createElement('div');
      cell.className = 'photo-choice';
      const tile = thumbnailTile(src, label, () => { void recordUse(src); pick(src); });
      tile.dataset.url = src;
      const favorite = document.createElement('button');
      favorite.type = 'button'; favorite.className = 'photo-favorite';
      favorite.textContent = '☆'; favorite.setAttribute('aria-label', '收藏 ' + label);
      void fingerprint(src).then(id => {
        if (!favorite.isConnected) return;
        const active = ids('favorites').includes(id);
        favorite.textContent = active ? '★' : '☆';
        favorite.setAttribute('aria-pressed', String(active));
        favorite.setAttribute('aria-label', (active ? '取消收藏 ' : '收藏 ') + label);
      });
      favorite.onclick = async () => {
        await toggleFavorite(src);
        const active = ids('favorites').includes(await fingerprint(src));
        favorite.textContent = active ? '★' : '☆';
        favorite.setAttribute('aria-pressed', String(active));
        favorite.setAttribute('aria-label', (active ? '取消收藏 ' : '收藏 ') + label);
        if (preferences.view === 'favorites') void render(false);
      };
      const caption = document.createElement('span');
      caption.className = 'photo-caption'; caption.textContent = label; caption.title = label;
      cell.append(tile, favorite, caption); fragment.append(cell);
    }
    tiles.replaceChildren(fragment);
    highlight();
    count.textContent = ordered.length ? '显示 ' + Math.min(visible, ordered.length) + ' / ' + ordered.length + ' 张' : '没有符合条件的图片';
    more.hidden = visible >= ordered.length;
  }
  async function show(tab?: Source) {
    // 头图和正文选图器可同时挂载。每次打开都沿用上一次实际使用的偏好。
    preferences = readPreference(stored(KEY + ':preferences'));
    tab ??= preferences.source;
    const ticket = ++version;
    ++renderVersion;
    loading = true;
    photos = [];
    preferences.source = tab;
    persist();
    for (const t of tabs) t.setAttribute('aria-pressed', String(t.dataset.source === tab));
    for (const view of views) view.setAttribute('aria-pressed', String(view.dataset.photoView === preferences.view));
    filter.hidden = true; filter.onchange = null;
    tiles.textContent = '正在读取…'; count.textContent = ''; more.hidden = true;
    try {
      const result: Choice[] = tab === 'gallery'
        ? (await galleryPhotos()).items.map(({ src, title, featured, category }, i) => ({
          src, label: (title || '作品 ' + (i + 1)) + (featured ? '' : '（未精选）'), category: category || '未分类',
        }))
        : (await allUploads()).map((src, i) => ({ src, label: '图片 ' + (i + 1) + ' · ' + src.split('/').pop() }));
      if (ticket !== version) return;
      photos = result;
      loading = false;
      const names = [...new Set(photos.flatMap(item => item.category ? [item.category] : []))];
      filter.replaceChildren(new Option('全部分类', ''), ...names.map(name => new Option(name, name)));
      filter.value = names.includes(preferences.category) ? preferences.category : '';
      filter.hidden = names.length < 2;
      filter.onchange = () => { preferences.category = filter.value; persist(); void render(); };
      await render();
    } catch (error) {
      if (ticket === version) { loading = false; tiles.textContent = (error as Error).message; }
    }
  }
  for (const tab of tabs) tab.onclick = () => void show(tab.dataset.source === 'uploads' ? 'uploads' : 'gallery');
  for (const view of views) view.onclick = () => {
    preferences.view = view.dataset.photoView as View;
    for (const button of views) button.setAttribute('aria-pressed', String(button === view));
    persist(); void render();
  };
  search.oninput = () => void render();
  search.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); };
  more.onclick = () => { visible += PHOTO_BATCH; void render(false); };
  dialog.addEventListener('close', () => {
    version++; renderVersion++; loading = false;
    photos = []; search.value = ''; filter.onchange = null;
    tiles.replaceChildren(); count.textContent = ''; more.hidden = true;
  });
  return { show, highlight, tiles };
}
