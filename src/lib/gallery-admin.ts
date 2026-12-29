import type { GalleryItem } from './gallery';
import { allUploads, updateGallery, uploadPhoto, type GallerySnapshot } from './image-client';
import { adminThumbnail, thumbnailTile } from './photo-browser';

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
      };
    }
    const toggle = block.querySelector<HTMLInputElement>('[data-featured]')!;
    toggle.checked = item.featured;
    toggle.onchange = () => {
      remember();
      item.featured = toggle.checked;
      refresh();
      if (state.value) filterRows();
    };
    function move(to: number) {
      change(() => { items.splice(index, 1); items.splice(to, 0, item); });
      list.children[to].scrollIntoView({ block: 'nearest' });
      const next = list.children[to];
      const moved = next.querySelector<HTMLButtonElement>(to < index ? '[data-up]' : '[data-down]')!;
      (moved.disabled ? next.querySelector<HTMLButtonElement>('button:enabled') : moved)?.focus({ preventScroll: true });
    }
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
    result.hidden = !filtering && !!shown;
    result.textContent = filtering ? '找到 ' + shown + ' 张，重置筛选后可调整全局顺序。' : '还没有作品。上传图片或从媒体库选择即可加入画廊。';
  }
  function clearFilters() {
    query.value = state.value = category.value = '';
  }
  query.oninput = category.onchange = state.onchange = filterRows;
  button('ga-reset').onclick = () => { clearFilters(); filterRows(); };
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
  button('existing').onclick = async () => {
    const selected = new Map<string, number | undefined>();
    const existing = new Set(items.map(item => item.src));
    const count = get('[data-selected]');
    tiles.replaceChildren();
    count.textContent = '正在读取图片…';
    confirm.disabled = true;
    dialog.showModal();
    try {
      const uploads = (await allUploads()).filter(src => !existing.has(src));
      count.textContent = uploads.length ? '可多选' : '没有可添加的图片。';
      tiles.replaceChildren(...uploads.map((src, i) => thumbnailTile(src, `图片 ${i+1}`, tile => {
        if (selected.has(src)) selected.delete(src);
        else {
          const img = tile.querySelector('img')!;
          selected.set(src, img.naturalHeight ? img.naturalWidth / img.naturalHeight : undefined);
        }
        tile.setAttribute('aria-pressed', String(selected.has(src)));
        count.textContent = `已选择 ${selected.size} 张`;
        confirm.disabled = !selected.size;
      })));
      confirm.onclick = () => {
        clearFilters();
        change(() => items.unshift(...[...selected].map(([src, ratio]) => ({
          src, ratio, title: '', category: batchCategory.value.trim(), caption: '', featured: true,
        }))));
        dialog.close();
      };
    } catch (error) {
      count.textContent = (error as Error).message;
    }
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
