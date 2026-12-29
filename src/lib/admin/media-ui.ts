import { adminThumbnail } from '../photo-browser';

interface MediaItem {
  src: string; name: string; bytes: number; width: number; height: number; format: string;
  animated: boolean; metadata: boolean; duplicateOf?: string; trashed: boolean; builtin: boolean;
  previewSrc?: string; refs: { label: string; href?: string }[];
}
type Kind = 'convert' | 'replace' | 'trash' | 'restore' | 'purge';
interface Operation {
  kind: Kind; sources: string[]; replacement?: string;
  format?: 'webp' | 'jpeg' | 'avif' | 'png'; quality?: number; strip?: boolean;
}
interface Plan { current: string; target: string; changes: { name: string; action: string }[]; count: number; beforeBytes: number; afterBytes: number }
const root = document.querySelector<HTMLElement>('[data-media-library]');
if (root) initialize(root);

function initialize(root: HTMLElement) {
  const el = <T extends Element>(selector: string) => root.querySelector<T>(selector)!;
  const status = el<HTMLElement>('[data-media-status]');
  const grid = el<HTMLElement>('[data-media-grid]');
  const search = el<HTMLInputElement>('[data-media-search]');
  const unused = el<HTMLInputElement>('[data-media-unused]');
  const duplicates = el<HTMLInputElement>('[data-media-duplicates]');
  const trash = el<HTMLInputElement>('[data-media-trash]');
  const replacement = el<HTMLSelectElement>('[data-media-replacement]');
  const options = el<HTMLElement>('[data-media-options]');
  const planBox = el<HTMLElement>('[data-media-plan]');
  const previewButton = el<HTMLButtonElement>('[data-media-preview]');
  const applyButton = el<HTMLButtonElement>('[data-media-apply]');
  let items: MediaItem[] = [];
  let duplicateSources = new Set<string>();
  const upload = el<HTMLButtonElement>('[data-media-upload]');
  const picker = el<HTMLInputElement>('[data-media-files]');
  const all = el<HTMLButtonElement>('[data-media-select-all]');
  const clear = el<HTMLButtonElement>('[data-media-clear]');
  const tip = el<HTMLElement>('[data-media-tip]');
  const prev = el<HTMLButtonElement>('[data-media-prev]');
  const next = el<HTMLButtonElement>('[data-media-next]');
  const pageSize = 40;
  let page = 0, matches = 0;
  let current: MediaItem[] = [];
  const selected = new Set<string>();
  let kind: Kind | null = null;
  let plan: { input: Operation; result: Plan } | null = null;
  let busy = false, generation = 0;
  const size = (n: number) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
  function invalidate() {
    generation++;
    plan = null;
    planBox.hidden = true;
  }
  async function json<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, init);
    const data = await response.json() as T & { error?: string };
    if (!response.ok || data.error) throw new Error(data.error || '请求失败');
    return data;
  }
  function report(error: unknown) { status.textContent = error instanceof Error ? error.message : '操作失败'; }
  function visible() {
    const q = search.value.trim().toLocaleLowerCase();
    return items.filter(item => item.trashed === trash.checked
      && (!q || (item.name + ' ' + item.src).toLocaleLowerCase().includes(q))
      && (!unused.checked || !item.refs.length)
      && (!duplicates.checked || !!item.duplicateOf || duplicateSources.has(item.src)));
  }
  function updateActions() {
    const chosen = current.filter(i => selected.has(i.src));
    const editable = current.filter(item => !item.builtin).length;
    const locked = chosen.some(i=>i.refs.length);
    el<HTMLElement>('[data-media-selected]').textContent = selected.size
      ? '已选 ' + selected.size + ' 张' : '找到 ' + matches + ' 张';
    all.hidden = editable === selected.size;
    clear.hidden = !selected.size;
    all.disabled = clear.disabled = picker.disabled = busy;
    upload.disabled = busy || !picker.files?.length;
    prev.disabled = busy || page === 0;
    next.disabled = busy || (page + 1) * pageSize >= matches;
    for (const field of [search, unused, duplicates, trash]) field.disabled = busy;
    tip.hidden = !locked;
    tip.textContent = locked ? '已选图片中有正在使用的项目，展开「引用」查看位置。解除引用后才能移除。' : '';
    root.querySelectorAll<HTMLButtonElement>('[data-media-kind]').forEach(button => {
      const action = button.dataset.mediaKind as Kind;
      const inTrash = action === 'restore' || action === 'purge';
      button.hidden = !chosen.length || trash.checked !== inTrash || (action === 'replace' && chosen.length !== 1);
      button.disabled = busy || !chosen.length || chosen.some(i => i.builtin
        || (action === 'restore' || action === 'purge' ? !i.trashed : i.trashed)
        || (action === 'trash' || action === 'purge' ? !!i.refs.length : false))
        || (action === 'replace' && chosen.length !== 1);
    });
    for (const item of grid.querySelectorAll<HTMLInputElement>('input[data-selectable]')) {
      item.disabled = busy;
      item.checked = selected.has(item.dataset.selectable!);
      item.closest('article')!.classList.toggle('is-selected', item.checked);
    }
    previewButton.disabled = busy;
    applyButton.disabled = busy || !plan?.result.count;
  }
  function resetOptions() {
    if (kind) status.textContent = '';
    kind = null; options.hidden = true; invalidate(); updateActions();
  }
  function render() {
    const fragment = document.createDocumentFragment();
    const list = visible();
    matches = list.length;
    page = Math.min(page, Math.max(0,Math.ceil(matches / pageSize) - 1));
    current = list.slice(page * pageSize, (page + 1) * pageSize);
    for (const src of selected) if (!current.some(i => i.src === src)) selected.delete(src);
    el<HTMLElement>('[data-media-pager]').hidden = matches <= pageSize;
    el<HTMLElement>('[data-media-page]').textContent = '第 ' + (page+1) + ' / ' + Math.ceil(matches / pageSize) + ' 页';
    el<HTMLElement>('[data-media-empty]').hidden = !!matches;
    for (const item of current) {
      const card = document.createElement('article');
      card.className = 'media-card' + (selected.has(item.src) ? ' is-selected' : '');
      const img = document.createElement('img');
      img.loading = 'lazy'; img.decoding = 'async'; img.alt = item.name;
      img.src = adminThumbnail(item.src,item.trashed);
      const view = document.createElement('a');
      view.href = item.trashed ? '/api/admin/media/?trash='+encodeURIComponent(item.src) : item.src;
      view.target = '_blank'; view.rel = 'noopener';
      view.title = item.trashed ? '预览回收站图片' : '查看原图';
      view.append(img);
      const title = document.createElement('h2'); title.textContent = item.name;
      const info = document.createElement('p');
      info.textContent = item.width + ' × ' + item.height + ' · ' + item.format.toUpperCase() + ' · ' + size(item.bytes)
        + (item.animated ? ' · 动画' : '') + (item.metadata ? ' · 含元信息' : '') + (item.builtin ? ' · 内置作品，只读' : '') + (item.duplicateOf ? ' · 重复' : '');
      const details = document.createElement('details');
      const summary = document.createElement('summary'); summary.textContent = '引用 ' + item.refs.length + ' 处';
      details.append(summary);
      const refs = document.createElement('ul');
      for (const ref of item.refs) {
        const li = document.createElement('li');
        if (ref.href && ref.href.startsWith('/') && !ref.href.startsWith('//')) {
          const a = document.createElement('a'); a.href = ref.href; a.textContent = ref.label; li.append(a);
        } else li.textContent = ref.label;
        refs.append(li);
      }
      details.append(refs);
      const actions = document.createElement('div'); actions.className = 'media-card-actions';
      const label = document.createElement('label');
      const check = document.createElement('input'); check.type = 'checkbox'; check.checked = selected.has(item.src);
      if (!item.builtin) check.dataset.selectable = item.src;
      check.disabled = item.builtin || busy;
      check.addEventListener('change', () => {
        if (check.checked) selected.add(item.src); else selected.delete(item.src);
        card.classList.toggle('is-selected', check.checked); resetOptions();
      });
      label.append(check, ' 选择');
      if (!item.builtin) actions.append(label);
      if (!item.trashed) {
        const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = '复制地址';
        copy.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(new URL(item.src, location.origin).href); status.textContent = '地址已复制'; }
          catch { status.textContent = '复制失败：' + item.src; }
        });
        actions.append(copy);
      }
      card.append(view, title, info);
      if (item.refs.length) card.append(details);
      card.append(actions); fragment.append(card);
    }
    grid.replaceChildren(fragment);
    updateActions();
  }
  async function reload() {
    const data = await json<{ items: MediaItem[]; totalBytes: number; limit: number }>('/api/admin/media/');
    items = data.items;
    duplicateSources = new Set(items.flatMap(item => item.duplicateOf ? [item.duplicateOf] : []));
    selected.clear(); resetOptions();
    el<HTMLElement>('[data-media-summary]').textContent = items.length + ' 项 · 原图 ' + size(data.totalBytes) + ' · 每批最多 ' + size(data.limit);
    replacement.replaceChildren();
    const blank = document.createElement('option'); blank.value = ''; blank.textContent = '选择图片'; replacement.append(blank);
    for (const item of items.filter(i => !i.trashed && !i.builtin)) {
      const option = document.createElement('option'); option.value = item.src; option.textContent = item.name + ' · ' + item.src; replacement.append(option);
    }
    render();
  }
  function filtered() {
    page = 0; resetOptions(); render();
  }
  function jump(by:number) {
    page += by; selected.clear(); resetOptions(); render();
    root.querySelector('.media-filters')!.scrollIntoView({block:'start'});
    search.focus({preventScroll:true});
  }
  prev.onclick = () => jump(-1);
  next.onclick = () => jump(1);
  picker.onchange = updateActions;
  search.addEventListener('input', filtered);
  [unused, duplicates, trash].forEach(input => input.addEventListener('change', filtered));
  el('[data-media-select-all]').addEventListener('click', () => {
    for (const item of current) if (!item.builtin) selected.add(item.src);
    resetOptions();
  });
  el('[data-media-clear]').addEventListener('click', () => { selected.clear(); resetOptions(); });
  root.querySelectorAll<HTMLButtonElement>('[data-media-kind]').forEach(button => button.addEventListener('click', () => {
    invalidate(); kind = button.dataset.mediaKind as Kind; options.hidden = false;
    el<HTMLElement>('[data-media-convert]').hidden = kind !== 'convert';
    el<HTMLElement>('[data-media-replace]').hidden = kind !== 'replace';
    status.textContent = '请先预览变化。'; updateActions();
    options.scrollIntoView({block:'nearest'});
  }));
  options.addEventListener('input', invalidate);
  options.addEventListener('change', invalidate);
  el('[data-media-cancel]').addEventListener('click', resetOptions);
  function input(): Operation {
    if (!kind) throw new Error('请选择操作');
    const op: Operation = { kind, sources: [...selected] };
    if (!op.sources.length) throw new Error('请选择图片');
    if (kind === 'convert') {
      op.format = el<HTMLSelectElement>('[data-media-format]').value as Operation['format'];
      op.quality = Number(el<HTMLInputElement>('[data-media-quality]').value);
      if (!Number.isInteger(op.quality) || op.quality < 1 || op.quality > 100) throw new Error('质量应为 1 至 100');
      op.strip = el<HTMLInputElement>('[data-media-strip]').checked;
    }
    if (kind === 'replace') {
      op.replacement = replacement.value;
      if (!op.replacement || op.sources.includes(op.replacement)) throw new Error('请选择另一张图片');
    }
    return op;
  }
  async function post<T>(body: unknown) {
    return json<T>('/api/admin/media/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
  previewButton.addEventListener('click', async () => {
    if (busy) return;
    invalidate();
    const version = generation;
    try {
      const op = input(); busy = true; updateActions(); status.textContent = '正在预览…';
      const result = await post<Plan>({ action: 'preview', input: op });
      if (version !== generation) return;
      plan = { input: op, result };
      el<HTMLElement>('[data-media-size-change]').textContent = result.count + ' 项变化 · ' + size(result.beforeBytes) + ' → ' + size(result.afterBytes);
      const changes = el<HTMLElement>('[data-media-changes]'); changes.replaceChildren();
      for (const change of result.changes) {
        const li = document.createElement('li'); li.textContent = change.action + ' · ' + change.name; changes.append(li);
      }
      planBox.hidden = false; status.textContent = result.count ? '请核对后确认执行。' : '图片未发生变化。';
    } catch (error) { report(error); }
    finally { busy = false; updateActions(); }
  });
  applyButton.addEventListener('click', async () => {
    if (!plan || busy) return;
    const confirmed = plan;
    if (confirmed.input.kind === 'purge' && !window.confirm('永久移除后无法从回收站还原，确认继续？')) return;
    busy = true; updateActions();
    try {
      const result = await post<{ count: number; backup: string }>({
        action: 'apply', input: confirmed.input, current: confirmed.result.current, target: confirmed.result.target, confirm: true
      });
      await reload(); status.textContent = '已完成 ' + result.count + ' 项操作。可在「备份与恢复」中撤销。';
    } catch (error) { invalidate(); report(error); }
    finally { busy = false; updateActions(); }
  });
  async function uploadFile(file: File, strip: boolean) {
    const data = new FormData(); data.append('file', file); data.append('strip', strip ? '1' : '0');
    return json<{ url: string; width: number; height: number; duplicate?: boolean }>('/api/admin/upload/', { method: 'POST', body: data });
  }
  el('[data-media-upload]').addEventListener('click', async () => {
    if (busy) return;
    const files = Array.from(el<HTMLInputElement>('[data-media-files]').files ?? []);
    if (!files.length) { status.textContent = '请先选择图片'; return; }
    busy = true; invalidate(); updateActions();
    const results: string[] = [];
    try {
      for (const file of files) {
        try {
          const result = await uploadFile(file, el<HTMLInputElement>('[data-media-strip-upload]').checked);
          results.push(file.name + (result.duplicate ? ' 已存在' : ' 已上传'));
        } catch (error) { results.push(file.name + ' ' + (error instanceof Error ? error.message : '上传失败')); }
      }
      picker.value = '';
      if (results.some(r=>r.endsWith(' 已上传'))) {
        page = 0; search.value = ''; trash.checked = duplicates.checked = unused.checked = false;
      }
      await reload(); status.textContent = results.join('；');
    } catch (error) { report(error); }
    finally { busy = false; updateActions(); }
  });
  el('[data-media-upload-replacement]').addEventListener('click', async () => {
    if (busy) return;
    const file = el<HTMLInputElement>('[data-media-replacement-file]').files?.[0];
    if (!file) { status.textContent = '请先选择替换图'; return; }
    busy = true; invalidate(); updateActions();
    try {
      const result = await uploadFile(file, true);
      const saved = new Set(selected), savedKind = kind;
      await reload();
      for (const src of saved) selected.add(src);
      kind = savedKind; options.hidden = false;
      el<HTMLElement>('[data-media-replace]').hidden = false;
      replacement.value = result.url;
      el<HTMLInputElement>('[data-media-replacement-file]').value = '';
      render(); status.textContent = '替换图已就绪，请重新预览。';
    } catch (error) { report(error); }
    finally { busy = false; updateActions(); }
  });
  reload().catch(report);
}
