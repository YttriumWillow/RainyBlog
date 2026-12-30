import {
  createDefaultShelfDisplayConfig, DECOR_META, type DecorKind, type ShelfDisplayConfig, type ShelfBookConfig,
} from './display';
import { arrangeLibrary, fittingStyle, flatSpine, flatStyle, makeScene, type ShelfBay, type ShelfSource } from './library';
import type { mountScene } from './scene3d';
import { seriesPath } from '../series';
import { copyBinding, followRules, pinBinding } from './binding';
import { bindingTransfer } from './binding-transfer';
import { coverPicker } from './cover-picker';
import { loadSpineFont } from './lettering';

const root = document.querySelector<HTMLElement>('[data-shelf-admin]');
if (root?.querySelector('[data-shelf-payload]')) mountShelfAdmin(root);

function mountShelfAdmin(container: HTMLElement) {
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => container.querySelector<T>(selector)!;
  const act = (name: string) => get<HTMLButtonElement>(`[data-act="${name}"]`);
  const { source, config, revision: initialRevision } = JSON.parse(get('[data-shelf-payload]').textContent!) as {
    source: ShelfSource;
    config: ShelfDisplayConfig;
    revision: string;
  };
  let revision = initialRevision;
  const preview = get('[data-preview]');
  const workspace = get('.sa-workspace');
  const panels = [...container.querySelectorAll<HTMLButtonElement>('[data-panel-link]')];
  const canvas = get<HTMLCanvasElement>('[data-preview-scene]');
  const toggle = act('view');
  const groups = get('[data-categories]');
  const contents = get('[data-order]');
  const finder = get<HTMLInputElement>('[data-find]');
  const matches = get('[data-matches]');
  const sort = get<HTMLSelectElement>('[data-sort]');
  const auto = get<HTMLInputElement>('[data-auto]');
  const chips = get('[data-chips]');
  const toast = get('[data-toast]');
  const fields = [...container.querySelectorAll<HTMLElement>('[data-field]')];
  const items = [...container.querySelectorAll<HTMLButtonElement>('[data-add]')];

  type State = { config: ShelfDisplayConfig; id: string };
  let state = config;
  let saved = JSON.stringify(config);
  let shelf = arrangeLibrary(source, state);
  let current = shelf.bays[0];
  let active = current.volumes[0].entry;
  let categoryIds: string[] = [];
  const undo: State[] = [], redo: State[] = [];
  let timer = 0, saving = false;
  let scene: ReturnType<typeof mountScene> | undefined;
  let renderedBay: ShelfBay | undefined;
  const dirty = () => JSON.stringify(state) !== saved;
  function notify(message: string, error = false) {
    clearTimeout(timer);
    toast.textContent = message;
    toast.hidden = false;
    toast.classList.toggle('error', error);
    timer = window.setTimeout(() => (toast.hidden = true), error ? 6500 : 3200);
  }

  function button(text: string, click: () => void) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.onclick = click;
    return element;
  }

  function renderActions() {
    const changed = dirty();
    get('[data-dirty]').hidden = !changed;
    act('save').disabled = !changed || saving;
    act('save').textContent = saving ? '保存中…' : '保存陈列';
    act('undo').disabled = !undo.length;
    act('redo').disabled = !redo.length;
  }

  function snapshot(): State { return { config: structuredClone(state), id: active.id }; }
  function restore(next: State) {
    state = next.config;
    shelf = arrangeLibrary(source, state);
    select(next.id);
  }
  function change(update: () => void) {
    const before = snapshot();
    update();
    if (JSON.stringify(before.config) === JSON.stringify(state)) return;
    undo.push(before);
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    shelf = arrangeLibrary(source, state);
    select(active.id);
  }
  function step(from: State[], to: State[]) {
    const next = from.pop();
    if (!next) return;
    to.push(snapshot());
    restore(next);
    notify(from === undo ? '已撤销上一步。' : '已重做上一步。');
  }

  function moveCategory(direction: number) {
    const list = [...shelf.categories];
    const index = list.indexOf(current.category);
    if (!list[index + direction]) return;
    list.splice(index, 1);
    list.splice(index + direction, 0, current.category);
    change(() => { state.categories = list; });
  }
  function moveBook(id: string, to: number) {
    const from = categoryIds.indexOf(id);
    if (from < 0 || from === to || to < 0 || to >= categoryIds.length) return;
    const ids = [...categoryIds];
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    const category = current.category;
    change(() => {
      if (state.sort) delete state.sort[category];
      state.order = { ...state.order, [category]: ids };
      active = source.entries.find(entry => entry.id === id)!;
    });
  }

  function makeDraggable(element: HTMLButtonElement | HTMLCanvasElement, id?: string) {
    const target = (event: DragEvent) => id ?? scene?.hit(event)?.book;
    element.draggable = true;
    element.ondragstart = (e) => {
      const source = target(e);
      if (!e.dataTransfer || !source) { e.preventDefault(); return; }
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-shelf-book', source);
    };
    element.ondragover = (e) => {
      if (!e.dataTransfer?.types.includes('application/x-shelf-book')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      element.classList.add('drop-target');
    };
    element.ondragleave = () => element.classList.remove('drop-target');
    element.ondrop = (e) => {
      e.preventDefault();
      element.classList.remove('drop-target');
      moveBook(e.dataTransfer?.getData('application/x-shelf-book') ?? '', categoryIds.indexOf(target(e) ?? ''));
    };
  }

  function selectBay(index: number) {
    const bay = shelf.bays[index];
    if (bay) select(bay.volumes[0].entry.id);
  }

  function showPanel(name: string) {
    workspace.dataset.panel = name;
    for (const button of panels) {
      button.setAttribute('aria-pressed', String(button.dataset.panelLink === name));
    }
    if (name === 'library' && groups.childElementCount) followSelection();
  }
  for (const button of panels) button.onclick = () => showPanel(button.dataset.panelLink!);
  function selectSpine(id: string) {
    if (matchMedia('(max-width: 680px)').matches) showPanel('detail');
    select(id);
  }

  function renderDirectory() {
    const category = active.category;
    const catIndex = shelf.categories.indexOf(category);
    act('cat-up').disabled = catIndex === 0;
    act('cat-down').disabled = catIndex === shelf.categories.length - 1;
    const categoryBays = shelf.bays.filter(bay => bay.category === category);
    const entries = categoryBays.flatMap(bay => bay.volumes.map(v => v.entry));
    categoryIds = entries.map(entry => entry.id);
    sort.value = state.sort?.[category] ?? (state.order && Object.hasOwn(state.order, category) ? 'manual' : 'default');
    const firstBays = shelf.bays.filter(bay => !bay.part);
    groups.replaceChildren(...firstBays.map(bay => {
      const b = button(bay.category, () => selectBay(bay.index));
      b.setAttribute('aria-pressed', String(bay.category === category));
      const count = document.createElement('small');
      count.textContent = String(bay.count);
      b.append(count);
      return b;
    }));
    contents.replaceChildren(...entries.map((entry, i) => {
      const b = button(entry.title, () => select(entry.id));
      b.title = entry.title;
      b.setAttribute('aria-pressed', String(entry.id === active.id));
      const n = document.createElement('small');
      n.textContent = String(i + 1).padStart(2, '0');
      b.prepend(n);
      makeDraggable(b, entry.id);
      return b;
    }));
    followSelection();
  }

  function followSelection() {
    for (const region of [groups, contents]) {
      const selected = region.querySelector<HTMLElement>('[aria-pressed="true"]')!;
      const item = selected.getBoundingClientRect(), rail = region.getBoundingClientRect();
      const top = item.top - rail.top;
      if (top < 0 || top + selected.offsetHeight > region.clientHeight) {
        region.scrollTop += top - region.clientHeight / 2;
      }
      if (item.left < rail.left || item.right > rail.right) {
        region.scrollLeft += item.left - rail.left - (region.clientWidth - item.width) / 2;
      }
    }
  }

  function renderPreview() {
    const { index, category, layout, volumes } = current;
    get('[data-category]').textContent = category;
    get('[data-bay-number]').textContent = `第 ${index + 1} 格 / 共 ${shelf.bays.length} 格`;
    act('prev').disabled = index === 0;
    act('next').disabled = index === shelf.bays.length - 1;
    preview.replaceChildren();
    preview.style.cssText = flatStyle(layout);
    for (const decor of layout.decors) {
      const wrap = document.createElement('div');
      wrap.className = 'flat-decor';
      wrap.style.cssText = fittingStyle(decor, layout);
      wrap.append(get(`[data-add="${decor.kind}"] .shelf-decor`).cloneNode(true));
      preview.append(wrap);
    }
    for (const fitting of layout.bookends) {
      const end = document.createElement('span');
      end.className = 'flat-end';
      end.setAttribute('aria-hidden', 'true');
      end.append(document.createElement('i'));
      end.style.cssText = fittingStyle(fitting, layout);
      preview.append(end);
    }
    volumes.forEach(({ entry, visual, series }, j) => {
      const b = button('', () => selectSpine(entry.id));
      b.className = 'flat-book';
      const { style, columns } = flatSpine(layout.books[j], layout, entry.title, visual.band, series);
      b.style.cssText = style;
      b.setAttribute('aria-pressed', String(entry.id === active.id));
      b.title = entry.title;
      b.setAttribute('aria-label', entry.title);
      b.dataset.tone = visual.tone;
      b.dataset.tilt = visual.tilt;
      b.toggleAttribute('data-band', visual.band);
      b.toggleAttribute('data-diamond', visual.trim === 'diamond');
      b.toggleAttribute('data-featured', !!visual.featured);
      for (const column of columns) {
        const spine = document.createElement('span');
        spine.textContent = column;
        b.append(spine);
      }
      if (series) {
        b.dataset.seriesName = series.name;
        const mark = document.createElement('i');
        mark.className = 'set-imprint'; mark.setAttribute('aria-hidden','true');
        const label = document.createElement('b');
        label.textContent = String(series.number).padStart(2,'0');
        const ns = 'http://www.w3.org/2000/svg';
        const line = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
        line.setAttribute('viewBox','0 0 100 12');
        line.setAttribute('preserveAspectRatio','none');
        path.setAttribute('d',seriesPath(series.index));
        line.append(path); mark.append(label,line); b.append(mark);
      }
      makeDraggable(b, entry.id);
      preview.append(b);
    });
    const i = categoryIds.indexOf(active.id);
    act('earlier').disabled = i === 0;
    act('later').disabled = i === categoryIds.length - 1;
    get('[data-book-number]').textContent = `分类内第 ${i+1} 本，共 ${categoryIds.length} 本`;
    if (scene) {
      scene.preview(active.id, current === renderedBay ? undefined : makeScene([current]));
      renderedBay = current;
    }
  }

  const resize = new ResizeObserver(() => scene?.resize());
  function closeScene() {
    resize.disconnect();
    scene?.dispose();
    scene = renderedBay = undefined;
    canvas.hidden = true;
    preview.hidden = false;
    toggle.setAttribute('aria-pressed', 'false');
  }
  function unavailable() {
    closeScene();
    toggle.disabled = true;
    notify('此设备暂时无法显示立体预览，已切回正视图。');
  }
  canvas.addEventListener('webglcontextlost', unavailable);
  canvas.onclick = (event) => {
    const id = scene?.hit(event)?.book;
    if (id) selectSpine(id);
  };
  makeDraggable(canvas);
  toggle.onclick = async () => {
    if (scene) { closeScene(); return; }
    toggle.disabled = true;
    try {
      const [{ mountScene }] = await Promise.all([
        import('./scene3d'), loadSpineFont(source.entries.map(entry => entry.title)),
      ]);
      scene = mountScene(canvas, makeScene([current]));
      renderedBay = current;
      preview.hidden = true;
      canvas.hidden = false;
      scene.resize();
      scene.preview(active.id);
      resize.observe(canvas);
      toggle.setAttribute('aria-pressed', 'true');
      toggle.disabled = false;
    } catch {
      unavailable();
    }
  };
  window.addEventListener('pagehide', event => {
    if (!event.persisted && scene) closeScene();
  });

  function permitAutomatic(key: string) {
    if (state.quietBays) state.quietBays = state.quietBays.filter(k => k !== key);
  }
  function emptyBay(key: string) {
    state.decors = state.decors.filter(d => d.bayKey !== key);
    state.quietBays = [...new Set([...(state.quietBays ?? []), key])];
  }
  function renderDecor() {
    auto.checked = !!state.autoDecor;
    const { ornaments, auto: suggested, bayKey } = current;
    chips.replaceChildren();
    for (const item of ornaments) {
      const chip = document.createElement('div');
      const label = DECOR_META[item.kind].label;
      const pos = item.position === 'left' ? '左' : '右';
      const move = button(`${label} · ${pos}侧${suggested ? '（自动）' : ''} ⇄`, () => change(() => {
        if (suggested) {
          state.decors.push({ ...item, id: `place-${Date.now()}`, position: 'left' });
        } else item.position = item.position === 'left' ? 'right' : 'left';
      }));
      move.title = '切换摆件位置';
      const remove = button('×', () => change(() => {
        if (ornaments.length === 1) emptyBay(bayKey);
        else state.decors = state.decors.filter(d => d !== item);
      }));
      remove.setAttribute('aria-label', '移除' + label);
      chip.append(move, remove);
      chips.append(chip);
    }
    if (!ornaments.length) chips.textContent = '本格留空，选择下方摆件即可添加。';
    act('decor-clear').disabled = !ornaments.length;
  }

  const covers = coverPicker(container, cover => change(() => {
    const updated = { ...state.books[active.id] };
    if (cover) updated.cover = cover;
    else delete updated.cover;
    if (Object.keys(updated).length) state.books[active.id] = updated;
    else delete state.books[active.id];
  }));

  function select(id: string) {
    current = shelf.bays.find(bay => bay.volumes.some(v => v.entry.id === id)) ?? shelf.bays[0];
    const volume = current.volumes.find(v => v.entry.id === id) ?? current.volumes[0];
    active = volume.entry;
    const url = new URL(location.href);
    if (url.searchParams.get('book') !== active.id) {
      url.searchParams.set('book', active.id);
      history.replaceState(history.state, '', url);
    }
    const selected = document.activeElement;
    const region = [preview, contents, groups].find(el => el.contains(selected));
    renderDirectory();
    renderPreview();
    renderDecor();
    if (region) region.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    get('[data-title]').textContent = active.title;
    get('[data-date]').textContent = `${active.category} · ${active.date} · ${active.words} 字`;
    get<HTMLAnchorElement>('[data-edit]').href = `/admin/posts/${encodeURIComponent(active.id)}/`;
    get<HTMLAnchorElement>('[data-locate]').href = `/?book=${encodeURIComponent(active.id)}`;
    if (volume.series) get('[data-date]').textContent += ' · ' + volume.series.name + ' 第 ' + volume.series.number + ' 卷';
    const override = state.books[active.id] ?? {};
    covers.render(active.id, active.title, current.layout.books[current.volumes.indexOf(volume)].height,
      volume.visual.tone, volume.visual.cover, Boolean(override.cover));
    const locked = !!override.locked;
    act('lock').setAttribute('aria-pressed',String(locked));
    act('lock').textContent = locked ? '解锁装帧' : '锁定装帧';
    get('[data-lock-hint]').textContent = locked ? '已锁定纸色、纹饰、尺寸和封面。解锁后恢复原来的配置。' :
      '批量套用保留封面、摆放和锁定项，保存陈列后生效。';
    get<HTMLButtonElement>('[data-cover-open]').disabled = get<HTMLButtonElement>('[data-cover-reset]').disabled = locked;
    act('book-reset').disabled = locked || Object.keys(override).length === 0;
    for (const field of fields) {
      const key = field.dataset.field as keyof ShelfBookConfig;
      for (const b of field.querySelectorAll<HTMLButtonElement>('[data-value]')) {
        b.disabled = locked && key !== 'tilt';
        b.setAttribute('aria-pressed', String(b.dataset.value === (override[key] ?? '')));
      }
    }
    renderActions();
  }

  for (const field of fields) {
    const key = field.dataset.field as keyof ShelfBookConfig;
    for (const b of field.querySelectorAll<HTMLButtonElement>('[data-value]')) {
      b.onclick = () => change(() => {
        const values = { ...state.books[active.id], [key]: b.dataset.value };
        if (!b.dataset.value) delete values[key];
        if (Object.keys(values).length) state.books[active.id] = values;
        else delete state.books[active.id];
      });
    }
  }

  for (const item of items) item.onclick = () => change(() => {
    const bayKey = current.bayKey;
    permitAutomatic(bayKey);
    state.decors.push({
      bayKey, kind: item.dataset.add as DecorKind, id: `place-${Date.now()}`,
      position: state.decors.some(d => d.bayKey === bayKey && d.position === 'right') ? 'left' : 'right',
    });
  });
  act('decor-clear').onclick = () => change(() => emptyBay(current.bayKey));
  act('decor-auto').onclick = () => change(() => {
    const key = current.bayKey;
    emptyBay(key);
    permitAutomatic(key);
    state.decors.push(...createDefaultShelfDisplayConfig().decors.filter(d => d.bayKey === key));
  });
  auto.onchange = () => change(() => { state.autoDecor = auto.checked; });
  act('lock').onclick = () => change(() => {
    const book = { ...state.books[active.id] };
    if (book.locked) delete book.locked;
    else book.locked = pinBinding(current.volumes.find(v => v.entry.id === active.id)!.visual);
    if (Object.keys(book).length) state.books[active.id] = book;
    else delete state.books[active.id];
  });
  act('follow').onclick = () => {
    const next = followRules(state.books, categoryIds);
    const count = categoryIds.filter(id => JSON.stringify(next[id]) !== JSON.stringify(state.books[id])).length;
    if (!count) return notify('本分类已按规则装帧，锁定的书保持原样。');
    change(() => { state.books = next; });
    notify('已为 ' + count + ' 本书预览自动装帧，可撤销。');
  };
  const transfer = bindingTransfer(get<HTMLDialogElement>('[data-transfer]'), source.entries);
  act('copy-style').disabled = source.entries.length < 2;
  act('copy-style').onclick = () => {
    const look = current.volumes.find(v => v.entry.id === active.id)!.visual;
    transfer(active, look, state.books, (ids, size) => {
      const next = copyBinding(state.books, active.id, look, ids, size);
      if (!next.count) return notify('所选图书已使用这套装帧。');
      change(() => { state.books = next.books; });
      notify(`已套用到 ${next.count} 本书。可撤销，保存陈列后生效。`);
    });
  };
  act('book-reset').onclick = () => change(() => { delete state.books[active.id]; });
  act('prev').onclick = () => selectBay(current.index - 1);
  act('next').onclick = () => selectBay(current.index + 1);
  act('cat-up').onclick = () => moveCategory(-1);
  act('cat-down').onclick = () => moveCategory(1);
  act('earlier').onclick = () => moveBook(active.id, categoryIds.indexOf(active.id) - 1);
  act('later').onclick = () => moveBook(active.id, categoryIds.indexOf(active.id) + 1);
  sort.onchange = () => change(() => {
    const category = current.category;
    if (state.order) delete state.order[category];
    if (state.sort) delete state.sort[category];
    if (sort.value === 'date' || sort.value === 'title' || sort.value === 'words') {
      state.sort = { ...state.sort, [category]: sort.value };
    }
  });

  function search() {
    const query = finder.value.toLowerCase().trim();
    matches.replaceChildren();
    matches.hidden = !query;
    if (!query) return;
    for (const entry of source.entries) {
      if (![entry.title, entry.category, entry.series, entry.id].join(' ').toLowerCase().includes(query)) continue;
      const match = button(`${entry.category} · ${entry.title}`, () => {
        finder.value = '';
        matches.hidden = true;
        select(entry.id);
        preview.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      matches.append(match);
    }
    if (!matches.childElementCount) matches.textContent = '没有匹配的文章';
  }
  finder.oninput = finder.onfocus = search;
  finder.onkeydown = (e) => {
    if (e.key === 'Escape') { finder.value = ''; search(); }
    if (e.key === 'Enter') matches.querySelector('button')?.click();
  };
  act('undo').onclick = () => step(undo, redo);
  act('redo').onclick = () => step(redo, undo);
  act('reset').onclick = () => {
    change(() => {
      const kept = Object.entries(state.books).filter(([,book]) => book.locked);
      state = { ...createDefaultShelfDisplayConfig(), books: Object.fromEntries(kept) };
    });
    notify('已恢复默认预览。可以撤销，保存后才会更新首页。');
  };
  act('save').onclick = async () => {
    const submitted = JSON.stringify(state);
    saving = true;
    renderActions();
    try {
      const response = await fetch('/api/admin/shelf-display/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: JSON.parse(submitted), revision }),
      });
      const result = await response.json() as { error?: string; config?: ShelfDisplayConfig; revision?: string };
      if (!response.ok || !result.config || !result.revision) {
        notify(result.error || '未能保存，请稍后重试。', true);
        return;
      }
      revision = result.revision;
      document.dispatchEvent(new CustomEvent('config-revision', { detail: { kind: 'shelf-display', revision } }));
      saved = JSON.stringify(result.config);
      if (JSON.stringify(state) === submitted) {
        restore({ config: result.config, id: active.id });
      }
      notify(dirty() ? '已保存提交的陈列，仍有新的改动待保存。' : '已保存，刷新首页即可看到新陈列。');
    } catch {
      notify('未能保存。改动仍在，请检查网络后重试。', true);
    } finally {
      saving = false;
      renderActions();
    }
  };
  window.addEventListener('beforeunload', (event) => {
    if (dirty()) event.preventDefault();
  });
  document.addEventListener('config-restored', () => { saved = JSON.stringify(state); });
  window.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
    if (document.querySelector('dialog[open]')) {
      if (event.key.toLowerCase() === 's') event.preventDefault();
      return;
    }
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      act('save').click();
    }
    if (event.target === finder) return;
    if (key === 'z' || key === 'y') {
      event.preventDefault();
      act(key === 'y' || event.shiftKey ? 'redo' : 'undo').click();
    }
  });
  const initial = new URL(location.href).searchParams.get('book');
  if (initial) showPanel('detail');
  select(initial ?? active.id);
}
