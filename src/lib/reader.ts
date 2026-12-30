import { onPage } from './page';
import { mountReaderPreferences } from './reader-preferences';
import { affectsMark, blockToken, isSavedKey, localReading, locateBlock, readLabel, type ReadingMark } from './reading-log';
import { clamp } from './shelf/random';

export function takeReaderIntent(url: URL) {
  const reread = url.searchParams.get('reread') === '1';
  const resume = url.searchParams.get('resume') === '1';
  if (reread) url.searchParams.delete('reread');
  if (resume) url.searchParams.delete('resume');
  return { reread, resume: resume && !reread && !url.hash };
}

export function readerPercent(rect: { top: number; bottom: number; height: number }, viewport: number, line: number) {
  if (rect.height <= 0 || rect.top >= line) return 0;
  if (rect.bottom <= viewport + 1) return 100;
  return clamp(Math.round(100 * (line - rect.top) / rect.height), 1, 99);
}

export function canTrackReaderPosition(mark: ReadingMark | undefined, rereading: boolean, actualScroll: boolean) {
  return actualScroll && (rereading || mark?.percent !== 100);
}

const readingLine = () => Math.min(175, Math.max(132, innerHeight * .25), innerHeight - 1);
const scrollKeys = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ']);

function lastBefore<T>(items: readonly T[], y: number, top: (item: T) => number) {
  let first = 0;
  let last = items.length;
  while (first < last) {
    const mid = (first + last) >>> 1;
    if (top(items[mid]) <= y) first = mid + 1;
    else last = mid;
  }
  return first - 1;
}

function mountSections(root: HTMLElement, prose: HTMLElement, signal: AbortSignal, notify: (message: string) => void) {
  const template = root.querySelector<HTMLTemplateElement>('[data-section-copy]')!;
  const contents = root.querySelector<HTMLDetailsElement>('[data-reader-contents]');
  const chapter = contents?.querySelector<HTMLElement>('[data-reader-chapter]');
  const links = new Map<string, HTMLAnchorElement[]>();
  root.querySelectorAll<HTMLAnchorElement>('[data-reader-heading]').forEach(link => {
    const id = link.dataset.readerHeading!;
    const matching = links.get(id) ?? [];
    matching.push(link);
    links.set(id, matching);
  });

  const headings = [...prose.querySelectorAll<HTMLElement>('h2[id], h3[id], h4[id], h5[id], h6[id]')];
  const targets = new Map(headings.map(heading => [heading.id, heading]));
  let topPositions: Array<{ id: string; top: number }> | undefined;
  let activeId: string | undefined;
  let focusFrame = 0;
  let copyTimer = 0;
  let copied: HTMLButtonElement | undefined;
  let copyAttempt = 0;

  const update = () => {
    topPositions ??= headings.filter(heading => links.has(heading.id) && heading.getClientRects().length)
      .map(heading => ({ id: heading.id, top: heading.getBoundingClientRect().top + scrollY }));
    const current = topPositions[lastBefore(topPositions, scrollY + readingLine() + 2, item => item.top)]?.id;
    if (current === activeId) return;
    if (activeId) links.get(activeId)?.forEach(link => link.removeAttribute('aria-current'));
    if (current) links.get(current)?.forEach(link => link.setAttribute('aria-current', 'true'));
    if (chapter) chapter.textContent = current ? links.get(current)?.[0].textContent ?? '' : '';
    activeId = current;
  };

  for (const heading of headings) {
    if (heading.closest('[data-footnotes], .footnotes')) continue;
    const button = template.content.firstElementChild!.cloneNode(true) as HTMLButtonElement;
    button.setAttribute('aria-label', '复制章节链接');
    button.title = '复制章节链接';
    heading.append(button);
  }

  root.addEventListener('click', async event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>('[data-reader-heading]');
    if (link && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      if (contents) contents.open = false;
      const heading = targets.get(link.dataset.readerHeading!);
      if (!heading) return;
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => heading.focus({ preventScroll: true }));
    }

    const button = target.closest<HTMLButtonElement>('.reader-section-copy');
    const heading = button?.parentElement;
    if (!button || !heading) return;
    const attempt = ++copyAttempt;
    const url = new URL(location.pathname, location.origin);
    url.hash = encodeURIComponent(heading.id);
    try {
      await navigator.clipboard.writeText(url.href);
      if (signal.aborted || attempt !== copyAttempt) return;
      copied?.removeAttribute('data-copied');
      button.setAttribute('data-copied', '');
      copied = button;
      clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => button.removeAttribute('data-copied'), 2600);
      notify('章节链接已复制');
    } catch {
      if (signal.aborted || attempt !== copyAttempt) return;
      const address = new URL(location.href);
      address.hash = url.hash;
      history.replaceState(history.state, '', address);
      notify('请从地址栏复制章节链接');
    }
  }, { signal });

  if (contents) {
    contents.addEventListener('toggle', () => {
      if (!contents.open) return;
      const menu = contents.querySelector<HTMLElement>('nav')!;
      const active = menu.querySelector<HTMLElement>('[aria-current="true"]');
      if (active) menu.scrollTop += active.getBoundingClientRect().top - menu.getBoundingClientRect().top
        - (menu.clientHeight - active.offsetHeight) / 2;
      if (menu.getBoundingClientRect().bottom > innerHeight - 12) {
        contents.scrollIntoView({ behavior: 'instant', block: 'start' });
      }
    }, { signal });
    document.addEventListener('click', event => {
      if (contents.open && event.target instanceof Node && !contents.contains(event.target)) contents.open = false;
    }, { signal });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !contents.open || !contents.getClientRects().length || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      contents.open = false;
      contents.querySelector('summary')?.focus({ preventScroll: true });
    }, { signal });
  }
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(focusFrame);
    clearTimeout(copyTimer);
  }, { once: true });
  return { update, invalidate: () => { topPositions = undefined; } };
}

function mountBookmark(
  article: HTMLElement,
  prose: HTMLElement,
  signal: AbortSignal,
  notify: (message: string) => void,
  findBlock: () => { element?: Element; index: number },
  blocks: () => Element[],
  intent: ReturnType<typeof takeReaderIntent>,
) {
  const id = article.dataset.readerId!;
  const storage = localReading();
  const footer = article.querySelector<HTMLElement>('[data-reader-controls]')!;
  const status = footer.querySelector<HTMLElement>('[data-reader-status]')!;
  const finish = footer.querySelector<HTMLButtonElement>('[data-finish]')!;
  const clear = footer.querySelector<HTMLButtonElement>('[data-forget]')!;
  const resume = article.querySelector<HTMLButtonElement>('[data-resume]')!;
  const flag = article.querySelector<HTMLButtonElement>('[data-save-for-later]')!;
  const nextVolume = article.querySelector<HTMLElement>('[data-next-volume]');
  const volumes = new Map([...article.querySelectorAll<HTMLElement>('[data-volume-status]')]
    .map(node => [node.dataset.volumeStatus!, node]));
  let mark = storage.get(id);
  let rereading = intent.reread && mark?.percent === 100;
  let cleared = false;
  let restoreObserver: ResizeObserver | undefined;
  let restoring = false;
  let restoreFrame = 0;
  let restoreTimer = 0;
  let saveTimer = 0;
  let shortTimer = 0;
  let changed = false;
  let intentUntil = 0;

  function updateVolume(volumeId: string, record: ReadingMark | undefined) {
    const label = volumes.get(volumeId);
    if (!label) return;
    label.textContent = !record ? '未读' : record.percent === 100 ? '已读' :
      record.completedAt ? `重读至 ${record.percent}%` : `读到 ${record.percent}%`;
    label.hidden = false;
  }

  function update() {
    const complete = mark?.percent === 100;
    finish.hidden = complete && !rereading;
    clear.hidden = !mark;
    status.textContent = complete ? (rereading ? '正在重读 · 进度存于本机' : '已读 · 仅存于本机') :
      mark ? `${mark.completedAt ? '重读至' : '读到'} ${mark.percent}% · 仅存于本机` : '阅读进度仅存于本机';
    if (mark) resume.textContent = readLabel(mark);
    resume.hidden = !mark || (complete && rereading);
    if (nextVolume) {
      const label = complete && !rereading ? '继续下一卷' : '下一卷';
      nextVolume.textContent = `${label} · 第 ${nextVolume.dataset.nextVolume} 卷`;
    }
    updateVolume(id, mark);
  }

  function updateSaved() {
    flag.setAttribute('aria-pressed', String(storage.saved(id)));
  }

  function save(next?: ReadingMark) {
    if (!storage.set(id, next)) {
      status.textContent = '浏览器无法保存阅读记录';
      notify(status.textContent);
      return;
    }
    mark = next ? storage.get(id) ?? next : undefined;
    if (!mark || mark.percent === 100) rereading = false;
    update();
  }

  function snapshot(complete = false) {
    const rect = prose.getBoundingClientRect();
    const percent = complete ? 100 : readerPercent(rect, innerHeight, readingLine());
    if (!percent || !prose.childElementCount) return;
    if (!complete && !rereading && storage.get(id)?.percent === 100) return;
    const { element, index } = findBlock();
    const block = element?.getBoundingClientRect() ?? rect;
    const offset = clamp((readingLine() - block.top) / Math.max(1, block.height), 0, 1);
    save({ percent, block: index, token: element ? blockToken(element) : 0, offset, at: Date.now() });
  }

  function flush() {
    clearTimeout(saveTimer);
    if (!restoring && article.isConnected && canTrackReaderPosition(mark, rereading, changed)) snapshot();
    changed = false;
  }

  function cancelRestore() {
    restoring = false;
    restoreObserver?.disconnect();
    cancelAnimationFrame(restoreFrame);
    clearTimeout(restoreTimer);
  }

  function prepareJump() {
    flush();
    intentUntil = 0;
    cancelRestore();
  }

  function restore() {
    if (!mark || mark.percent === 100) return;
    const target = mark;
    const items = blocks();
    const block = items[locateBlock(target, items.map(blockToken))];
    const align = () => {
      if (!restoring || signal.aborted) return;
      const rect = (block ?? prose).getBoundingClientRect();
      const offset = block ? target.offset : target.percent / 100;
      const delta = rect.top + offset * rect.height - readingLine();
      if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' });
    };
    prepareJump();
    restoring = true;
    restoreFrame = requestAnimationFrame(align);
    // 字体和图片加载时短暂跟随书签。读者开始操作就还回滚动控制权。
    if (typeof ResizeObserver === 'function') {
      restoreObserver = new ResizeObserver(align);
      restoreObserver.observe(article);
      restoreObserver.observe(prose);
    }
    restoreTimer = window.setTimeout(cancelRestore, 1800);
  }

  function canReadShort() {
    if (document.hidden || mark || cleared || restoring || !prose.childElementCount) return false;
    const rect = prose.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.height > 0;
  }

  function checkShort() {
    if (!canReadShort()) {
      clearTimeout(shortTimer);
      shortTimer = 0;
    } else if (!shortTimer) {
      shortTimer = window.setTimeout(() => {
        shortTimer = 0;
        if (canReadShort() && !storage.get(id)) snapshot(true);
      }, 8000);
    }
  }

  function refresh() {
    changed = false;
    intentUntil = 0;
    mark = storage.get(id);
    if (!mark) rereading = false;
    cancelRestore();
    update();
  }

  const noteIntent = () => {
    cancelRestore();
    intentUntil = performance.now() + 1000;
  };
  const inPanel = (event: Event) => event.target instanceof Element &&
    !!event.target.closest('dialog, .reader-contents__nav');

  resume.addEventListener('click', () => {
    if (mark?.percent !== 100) {
      restore();
      return;
    }
    prepareJump();
    rereading = true;
    const title = article.querySelector<HTMLElement>('.article__title')!;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
    update();
  }, { signal });
  finish.addEventListener('click', () => {
    prepareJump();
    snapshot(true);
    if (finish.hidden) {
      status.tabIndex = -1;
      status.focus({ preventScroll: true });
    }
  }, { signal });
  clear.addEventListener('click', () => {
    prepareJump();
    cleared = true;
    save();
    if (clear.hidden) finish.focus({ preventScroll: true });
  }, { signal });
  flag.addEventListener('click', () => {
    const saved = !storage.saved(id);
    if (storage.saveForLater(id, saved)) {
      updateSaved();
      notify(saved ? '已加入稍后读' : '已移出稍后读');
    } else notify('浏览器无法保存稍后读');
  }, { signal });
  window.addEventListener('wheel', event => {
    if (event.deltaY && !event.ctrlKey && !inPanel(event)) noteIntent();
  }, { signal, passive: true });
  window.addEventListener('touchstart', cancelRestore, { signal, passive: true });
  window.addEventListener('touchmove', event => { if (!inPanel(event)) noteIntent(); }, { signal, passive: true });
  window.addEventListener('pointerdown', event => {
    cancelRestore();
    if (event.isPrimary && event.clientX >= document.documentElement.clientWidth) noteIntent();
  }, { signal, passive: true });
  window.addEventListener('keydown', event => {
    if (!scrollKeys.has(event.key) || event.defaultPrevented || event.altKey || inPanel(event)) return;
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return;
    if (event.key === ' ' && event.target instanceof Element && event.target.closest('button, summary')) return;
    noteIntent();
  }, { signal });
  document.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('a[href^="#"]')) prepareJump();
  }, { signal, capture: true });
  window.addEventListener('hashchange', prepareJump, { signal });
  window.addEventListener('scroll', () => {
    if (restoring || document.hidden || !canTrackReaderPosition(mark, rereading, performance.now() <= intentUntil)) return;
    changed = true;
    // 等滚动停稳后再记段落，避免来回翻动时逐段改写。
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flush, 210);
  }, { signal, passive: true });
  window.addEventListener('storage', event => {
    if (isSavedKey(event.key, id)) updateSaved();
    if (affectsMark(event.key, id)) {
      cleared = !storage.get(id);
      refresh();
    }
    for (const volumeId of volumes.keys()) {
      if (volumeId !== id && affectsMark(event.key, volumeId)) updateVolume(volumeId, storage.get(volumeId));
    }
  }, { signal });
  window.addEventListener('pagehide', flush, { signal });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    refresh();
    updateSaved();
    for (const volumeId of volumes.keys()) updateVolume(volumeId, storage.get(volumeId));
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    checkShort();
  }, { signal });
  signal.addEventListener('abort', () => {
    flush();
    cancelRestore();
    clearTimeout(shortTimer);
  }, { once: true });

  for (const volumeId of volumes.keys()) updateVolume(volumeId, volumeId === id ? mark : storage.get(volumeId));
  update();
  updateSaved();
  footer.hidden = false;
  flag.hidden = false;
  if (intent.resume) restore();
  return { checkShort, prepareJump };
}

if (typeof document !== 'undefined') onPage('[data-reading-page]', (root, signal) => {
  const article = root.querySelector<HTMLElement>('.article')!;
  const prose = article.querySelector<HTMLElement>('.prose')!;
  const bar = article.querySelector<HTMLElement>('[data-reader-progress]')!;
  const notice = article.querySelector<HTMLElement>('[data-reader-notice]')!;
  const url = new URL(location.href);
  const intent = takeReaderIntent(url);
  if (url.href !== location.href) history.replaceState(history.state, '', url);
  let frame = 0;
  let noticeTimer = 0;
  let prevPercent = -1;
  let visibleBlocks: Element[] | undefined;

  const blocks = () => visibleBlocks ??= Array.from(prose.children).filter(element => element.getClientRects().length);
  const findBlock = () => {
    const items = blocks();
    const index = Math.max(0, lastBefore(items, readingLine(), element => element.getBoundingClientRect().top));
    return { element: items[index], index };
  };
  const notify = (message: string) => {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    noticeTimer = window.setTimeout(() => { notice.textContent = ''; }, 2600);
  };

  const sections = mountSections(root, prose, signal, notify);
  const bookmark = article.dataset.readerId ? mountBookmark(article, prose, signal, notify, findBlock, blocks, intent) : undefined;

  function schedulePaint() {
    if (frame || signal.aborted) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const percent = readerPercent(prose.getBoundingClientRect(), innerHeight, readingLine());
      if (percent !== prevPercent) {
        bar.style.setProperty('--reader-progress', String(percent / 100));
        bar.setAttribute('aria-valuenow', String(percent));
        prevPercent = percent;
      }
      sections.update();
      bookmark?.checkShort();
    });
  }

  function onLayout() {
    sections.invalidate();
    visibleBlocks = undefined;
    schedulePaint();
  }

  mountReaderPreferences(root, signal, apply => {
    bookmark?.prepareJump();
    const rect = prose.getBoundingClientRect();
    let anchor: Element | undefined;
    let offset = 0;
    let position = 0;
    if (rect.top <= readingLine()) {
      anchor = rect.bottom < readingLine() ? article.querySelector('.article__footer') ?? prose : findBlock().element ?? prose;
      const bounds = anchor.getBoundingClientRect();
      offset = rect.bottom < readingLine() ? 0 : clamp((readingLine() - bounds.top) / Math.max(1, bounds.height), 0, 1);
      position = bounds.top + offset * bounds.height;
    }
    apply();
    if (anchor) {
      const bounds = anchor.getBoundingClientRect();
      const delta = bounds.top + offset * bounds.height - position;
      if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' });
    }
    onLayout();
  });

  root.dataset.readerReady = '';
  bar.hidden = !prose.childElementCount;
  const layoutObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onLayout) : undefined;
  layoutObserver?.observe(prose);
  layoutObserver?.observe(article);
  prose.addEventListener('toggle', onLayout, { signal, capture: true });
  window.addEventListener('resize', onLayout, { signal, passive: true });
  window.addEventListener('scroll', schedulePaint, { signal, passive: true });
  window.addEventListener('pageshow', schedulePaint, { signal });
  signal.addEventListener('abort', () => {
    layoutObserver?.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(noticeTimer);
  }, { once: true });
  schedulePaint();
});
