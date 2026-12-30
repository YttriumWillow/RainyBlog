import type { GalleryItem } from './gallery';
import { updateGallery, uploadPhoto, type GallerySnapshot } from './image-client';
import { adminThumbnail, thumbnailTile } from './photo-browser';
import { requestPhotoPage } from './photo-picker-client';
import { isUpload } from './images';
import { moveGalleryItem } from './gallery-order';

const payload = document.querySelector('[data-gallery]');
if (payload) manage(JSON.parse(payload.textContent!));

function manage(initial: GallerySnapshot) {
  const get = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
  const button = (name: string) => get<HTMLButtonElement>(`[data-${name}]`);
  const save = button('save'), revert = button('revert');
  const files = get<HTMLInputElement>('[data-files]');
  const batchCategory = get<HTMLInputElement>('[data-batch]');
  const options = get<HTMLDataListElement>('#gallery-categories');
  const list = get('[data-images]'), status = get('[data-status]'), drop = get('[data-drop]');
  const row = get<HTMLTemplateElement>('[data-row]');
  const dialog = get<HTMLDialogElement>('[data-library]');
  const tiles = get('[data-tiles]'), confirm = button('confirm');
  const query = get<HTMLInputElement>('[data-ga-query]');
  const category = get<HTMLSelectElement>('[data-ga-category]');
  const state = get<HTMLSelectElement>('[data-ga-state]');
  const result = get('[data-ga-result]');
  const history: string[] = [];
  const selection = new Set<string>();
  const selectAll = get<HTMLInputElement>('[data-select-all]');
  const bulkCategory = get<HTMLInputElement>('[data-bulk-category]');
  const orderStatus = get('[data-order-status]');
  let dragged: string | undefined;
  let { items, revision } = initial;
  let saved = JSON.stringify(items);
  let busy = false;
  const dirty = () => saved !== JSON.stringify(items);

  function say(message: string, error = false) {
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle('error', error);
    if (error) status.scrollIntoView({ block: 'nearest' });
  }
  function refresh() {
    let selected = 0;
    const ranks = list.querySelectorAll<HTMLElement>('[data-rank]');
    items.forEach((item, i) => {
      const label = ranks[i];
      if (!item.featured) {
        label.textContent = '未精选';
        label.classList.remove('front');
        return;
      }
      const rank = String(++selected).padStart(2, '0');
      label.classList.toggle('front', selected <= 3);
      label.textContent = selected <= 3 ? rank + ' · 首页' : rank;
    });
    get('[data-count]').textContent = `${selected} 幅精选 · 共 ${items.length} 张${dirty() ? ' · 尚未保存' : ''}`;
    save.disabled = busy || !dirty();
    revert.disabled = busy || !history.length;
    button('upload').disabled = button('existing').disabled = busy;
    batchCategory.disabled = busy;
    list.inert = busy;
    refreshSelection();
  }
  function visibleItems() {
    return items.filter((_, i) => !(list.children[i] as HTMLElement | undefined)?.hidden);
  }
  function refreshSelection() {
    const visible = visibleItems();
    const existing = new Set(items.map(i => i.src));
    for (const src of selection) if (!existing.has(src)) selection.delete(src);
    const checked = visible.filter(i => selection.has(i.src)).length;
    selectAll.checked = !!visible.length && checked === visible.length;
    selectAll.indeterminate = checked > 0 && checked < visible.length;
    selectAll.disabled = busy || !visible.length;
    get('[data-selection-count]').textContent = `已选择 ${selection.size} 张${selection.size > checked ? ` · 筛选外 ${selection.size - checked} 张` : ''}`;
    for (const name of ['clear-selection', 'apply-category', 'feature-on', 'feature-off']) {
      button(name).disabled = busy || !selection.size;
    }
    bulkCategory.disabled = busy;
  }
  function remember() {
    history.push(JSON.stringify(items));
    if (history.length > 40) history.shift();
    say('');
  }
  function change(update: () => void) {
    remember();
    update();
    render();
  }

  function entry(item: GalleryItem, index: number) {
    const block = row.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const link = block.querySelector('a')!, image = block.querySelector('img')!;
    const control = (name: string) => block.querySelector<HTMLButtonElement>(`[data-${name}]`)!;
    link.href = item.src;
    image.src = adminThumbnail(item.src);
    image.loading = 'lazy';
    image.decoding = 'async';
    image.alt = item.title || '作品 ' + (index + 1);
    for (const field of ['title', 'category', 'caption'] as const) {
      const input = block.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-${field}]`)!;
      input.value = item[field] ?? '';
      let editing = false;
      input.oninput = () => {
        if (!editing) remember();
        editing = true;
        item[field] = input.value;
        refresh();
      };
      input.onblur = () => {
        editing = false;
        if (field === 'category') refreshOptions();
        if (query.value || category.value || state.value) filterRows();
      };
    }
    const toggle = block.querySelector<HTMLInputElement>('[data-featured]')!;
    const selected = block.querySelector<HTMLInputElement>('[data-select]')!;
    const name = item.title || `作品 ${index + 1}`;
    selected.setAttribute('aria-label', `选择 ${name}`);
    toggle.setAttribute('aria-label', `精选 ${name}`);
    selected.checked = selection.has(item.src);
    selected.onchange = () => {
      if (selected.checked) selection.add(item.src); else selection.delete(item.src);
      refreshSelection();
    };
    toggle.checked = item.featured;
    toggle.onchange = () => {
      remember();
      item.featured = toggle.checked;
      refresh();
      if (state.value) filterRows();
    };
    function move(to: number, source = item, focusHandle = false) {
      const from = items.indexOf(source);
      if (list.classList.contains('is-filtered') || !movePossible(from, to)) return;
      change(() => { moveGalleryItem(items, from, to); });
      orderStatus.textContent = `已移至第 ${to + 1} 位。`;
      list.children[to].scrollIntoView({ block: 'nearest' });
      const next = list.children[to];
      const moved = next.querySelector<HTMLButtonElement>(focusHandle ? '[data-drag]' : to < from ? '[data-up]' : '[data-down]')!;
      (moved.disabled ? next.querySelector<HTMLButtonElement>('button:enabled') : moved)?.focus({ preventScroll: true });
    }
    function movePossible(from: number, to: number) {
      return from >= 0 && to >= 0 && to < items.length && from !== to;
    }
    const handle = control('drag');
    handle.title = '拖动排序，或使用上下方向键';
    handle.setAttribute('aria-label', '排序柄，使用上下方向键移动');
    handle.onkeydown = event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      move(items.indexOf(item) + (event.key === 'ArrowUp' ? -1 : 1), item, true);
    };
    handle.ondragstart = event => {
      if (busy || list.classList.contains('is-filtered')) { event.preventDefault(); return; }
      dragged = item.src;
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-gallery-index', String(index));
      }
      block.classList.add('is-dragging');
    };
    handle.ondragend = () => { dragged = undefined; clearDragMarks(); };
    block.ondragover = event => {
      if (!dragged || busy || list.classList.contains('is-filtered')) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      list.querySelectorAll('.is-drop-target').forEach(el => el.classList.remove('is-drop-target'));
      block.classList.add('is-drop-target');
    };
    block.ondrop = event => {
      if (!dragged || busy || list.classList.contains('is-filtered')) return;
      event.preventDefault();
      const source = items.find(i => i.src === dragged);
      dragged = undefined;
      clearDragMarks();
      if (source) move(items.indexOf(item), source);
    };
    control('up').disabled = control('top').disabled = index === 0;
    control('down').disabled = index === items.length - 1;
    control('up').onclick = () => move(index - 1);
    control('down').onclick = () => move(index + 1);
    control('top').onclick = () => move(0);
    control('remove').onclick = () => {
      change(() => items.splice(index, 1));
      say('已从画廊移出，原图和书封不变。可以撤销。');
    };
    return block;
  }
  function clearDragMarks() {
    list.querySelectorAll('.is-dragging, .is-drop-target').forEach(el => el.classList.remove('is-dragging', 'is-drop-target'));
  }
  function filterRows() {
    const q = query.value.trim().toLowerCase();
    const filtering = Boolean(q || category.value || state.value);
    let shown = 0;
    const rows = list.children;
    items.forEach((item,index) => {
      const block = rows[index] as HTMLElement;
      const group = item.category?.trim() || '';
      block.hidden = !!((category.value && category.value !== 'c:' + group) ||
        (state.value && item.featured !== (state.value === 'yes')) ||
        (q && ![item.title, item.caption, item.src].some(v=>v?.toLowerCase().includes(q))));
      if (!block.hidden) shown++;
    });
    list.classList.toggle('is-filtered', filtering);
    if (filtering) { dragged = undefined; clearDragMarks(); }
    list.querySelectorAll<HTMLButtonElement>('[data-drag]').forEach(handle => {
      handle.draggable = !filtering;
      handle.disabled = filtering;
    });
    result.hidden = !filtering && !!shown;
    result.textContent = filtering ? '找到 ' + shown + ' 张，重置筛选后可调整全局顺序。' : '还没有作品。上传图片或从媒体库选择即可加入画廊。';
    refreshSelection();
  }
  function clearFilters() {
    query.value = state.value = category.value = '';
  }
  query.oninput = category.onchange = state.onchange = filterRows;
  button('ga-reset').onclick = () => { clearFilters(); filterRows(); };
  selectAll.onchange = () => {
    for (const item of visibleItems()) {
      if (selectAll.checked) selection.add(item.src); else selection.delete(item.src);
    }
    syncSelectionRows();
  };
  function syncSelectionRows() {
    list.querySelectorAll<HTMLInputElement>('[data-select]').forEach((input, index) => {
      input.checked = selection.has(items[index].src);
    });
    refreshSelection();
  }
  button('clear-selection').onclick = () => { selection.clear(); syncSelectionRows(); };
  function bulkUpdate(update: (item: GalleryItem) => boolean) {
    const previous = JSON.stringify(items);
    let changed = 0;
    for (const item of items) if (selection.has(item.src) && update(item)) changed++;
    if (changed) {
      history.push(previous);
      if (history.length > 40) history.shift();
      render();
      say(`已更新 ${changed} 张。保存后生效，可以撤销。`);
    } else say('所选作品无需更改。');
  }
  button('apply-category').onclick = () => bulkUpdate(item => {
    const value = bulkCategory.value.trim();
    if ((item.category ?? '') === value) return false;
    item.category = value;
    return true;
  });
  for (const [name, featured] of [['feature-on', true], ['feature-off', false]] as const) {
    button(name).onclick = () => bulkUpdate(item => {
      if (item.featured === featured) return false;
      item.featured = featured;
      return true;
    });
  }
  function refreshOptions() {
    const values = new Set(items.map(i => i.category?.trim() || '').filter(Boolean));
    options.replaceChildren(...[...values].map(value => new Option(value, value)));
    const previous = category.value;
    category.replaceChildren(new Option('全部分类',''),new Option('未分类','c:'),
      ...[...values].map(value => new Option(value,'c:' + value)));
    if (previous && [...category.options].some(o=>o.value===previous)) category.value = previous;
  }
  function render() {
    refreshOptions();
    list.replaceChildren(...items.map(entry));
    filterRows();
    refresh();
  }
  revert.onclick = () => {
    const previous = history.pop();
    if (previous) { items = JSON.parse(previous); say(''); render(); }
  };
  async function upload(batch: File[]) {
    if (busy || !batch.length) return;
    busy = true;
    refresh();
    const added: GalleryItem[] = [];
    const errors: string[] = [];
    for (const [i, file] of batch.entries()) {
      say(`正在上传 ${i + 1} / ${batch.length}　${file.name}`);
      try {
        const uploaded = await uploadPhoto(file);
        if (items.some(i=>i.src===uploaded.src) || added.some(i=>i.src===uploaded.src)) {
          errors.push(file.name+'　画廊中已有相同图片，已跳过。');
          continue;
        }
        const title = file.name.replace(/\.[^.]+$/, '').slice(0, 100);
        added.push({ ...uploaded, title, category: batchCategory.value.trim(), caption: '', featured: true });
      } catch (error) {
        errors.push(`${file.name}　${(error as Error).message}`);
      }
    }
    busy = false;
    if (added.length) { clearFilters(); change(() => items.unshift(...added)); }
    else refresh();
    const success = added.length ? `已上传 ${added.length} 张。保存画廊后公开所选作品。` : '';
    say([success, ...errors].filter(Boolean).join('\n'), errors.length > 0);
  }
  button('upload').onclick = () => files.click();
  files.onchange = () => {
    void upload(Array.from(files.files ?? []));
    files.value = '';
  };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => {
    e.preventDefault();
    drop.classList.remove('over');
    void upload(Array.from(e.dataTransfer?.files ?? []));
  };
  const libraryQuery = get<HTMLInputElement>('[data-library-query]');
  const libraryMore = button('library-more');
  const libraryCount = get('[data-library-count]');
  const selectedCount = get('[data-selected]');
  let libraryRequest: AbortController | undefined;
  let libraryVersion = 0, libraryTimer = 0, libraryNext: number | null = null, libraryRevision = '';
  let librarySelection = new Map<string, number | undefined>();
  let libraryExisting = new Set<string>();

  function updateLibraryCount() {
    selectedCount.textContent = '已选择 ' + librarySelection.size + ' 张';
    confirm.disabled = !librarySelection.size;
  }
  async function loadLibrary(reset: boolean) {
    if (!reset && libraryNext === null) return;
    clearTimeout(libraryTimer);
    libraryRequest?.abort();
    const request = libraryRequest = new AbortController();
    const version = ++libraryVersion;
    const offset = reset ? 0 : libraryNext!;
    if (reset) {
      libraryNext = null;
      libraryRevision = '';
      tiles.textContent = '正在读取图片…';
      libraryCount.textContent = '';
    }
    libraryMore.hidden = true;
    try {
      // 已加入画廊的上传图片由服务端排除。超过请求上限的部分在当前页再次过滤。
      const exclude = [...libraryExisting].filter(isUpload).slice(0, 20000);
      const page = await requestPhotoPage({
        source: 'uploads', q: libraryQuery.value.trim().slice(0, 200),
        exclude, offset, limit: 24,
      }, request.signal);
      if (version !== libraryVersion || !dialog.open) return;
      if (!reset && libraryRevision !== page.revision) { void loadLibrary(true); return; }
      libraryRevision = page.revision;
      libraryNext = page.nextOffset;
      if (reset) tiles.replaceChildren();
      const fragment = document.createDocumentFragment();
      for (const { src, label } of page.items) {
        if (libraryExisting.has(src)) continue;
        const tile = thumbnailTile(src, label, button => {
          if (librarySelection.has(src)) librarySelection.delete(src);
          else {
            const image = button.querySelector('img')!;
            librarySelection.set(src, image.naturalHeight ? image.naturalWidth / image.naturalHeight : undefined);
          }
          button.setAttribute('aria-pressed', String(librarySelection.has(src)));
          updateLibraryCount();
        });
        tile.setAttribute('aria-pressed', String(librarySelection.has(src)));
        fragment.append(tile);
      }
      tiles.append(fragment);
      if (!tiles.children.length && libraryNext === null) tiles.textContent = '没有可添加的图片。';
      libraryCount.textContent = libraryExisting.size > 20000
        ? '已显示 ' + tiles.children.length + ' 张'
        : '已读取 ' + Math.min(offset + page.items.length, page.total) + ' / ' + page.total + ' 张';
      libraryMore.hidden = libraryNext === null;
    } catch (error) {
      if (version !== libraryVersion || request.signal.aborted) return;
      if (reset) tiles.textContent = (error as Error).message;
      else libraryCount.textContent = (error as Error).message;
      libraryMore.hidden = reset || libraryNext === null;
    }
  }
  button('existing').onclick = () => {
    librarySelection = new Map();
    libraryExisting = new Set(items.map(item => item.src));
    libraryQuery.value = '';
    updateLibraryCount();
    dialog.showModal();
    void loadLibrary(true);
  };
  libraryQuery.oninput = () => {
    libraryRequest?.abort(); libraryVersion++; clearTimeout(libraryTimer);
    libraryNext = null; libraryMore.hidden = true;
    libraryTimer = window.setTimeout(() => void loadLibrary(true), 200);
  };
  libraryQuery.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); };
  libraryMore.onclick = () => void loadLibrary(false);
  dialog.addEventListener('close', () => {
    libraryVersion++; libraryRequest?.abort(); clearTimeout(libraryTimer);
    tiles.replaceChildren(); libraryNext = null;
  });
  confirm.onclick = () => {
    if (!librarySelection.size) return;
    const existing = new Set(items.map(item => item.src));
    clearFilters();
    change(() => items.unshift(...[...librarySelection].filter(([src]) => !existing.has(src)).map(([src, ratio]) => ({
      src, ratio, title: '', category: batchCategory.value.trim(), caption: '', featured: true,
    }))));
    dialog.close();
  };
  button('close').onclick = () => dialog.close();
  save.onclick = async () => {
    busy = true;
    refresh();
    say('正在保存…');
    try {
      const updated = await updateGallery({ items, revision });
      items = updated.items;
      revision = updated.revision;
      document.dispatchEvent(new CustomEvent('config-revision', { detail: { kind: 'gallery', revision } }));
      saved = JSON.stringify(items);
      render();
      say('画廊已保存。');
    } catch (error) {
      say((error as Error).message, true);
    } finally {
      busy = false;
      refresh();
    }
  };
  window.addEventListener('beforeunload', event => {
    if (busy || dirty()) event.preventDefault();
  });
  document.addEventListener('config-restored', () => { saved = JSON.stringify(items); });
  window.addEventListener('keydown', event => {
    if (dialog.open || event.isComposing || !(event.ctrlKey || event.metaKey)) return;
    if (event.key.toLowerCase() === 's') { event.preventDefault(); save.click(); }
  });
  render();
}
