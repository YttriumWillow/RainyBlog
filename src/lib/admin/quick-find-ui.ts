import { matchQuickLinks, type DeskLink } from './quick-find';

export function mountQuickFind(dialog: HTMLDialogElement) {
  const button = document.querySelector<HTMLButtonElement>('[data-quick-open]')!;
  const field = dialog.querySelector<HTMLInputElement>('input')!;
  const results = dialog.querySelector<HTMLElement>('[role=listbox]')!;
  const status = dialog.querySelector<HTMLElement>('[role=status]')!;
  if (/Mac|iPhone|iPad/.test(navigator.platform)) button.querySelector('kbd')!.textContent = '⌘ K';
  const links: DeskLink[] = [
    { title: '写文章', href: '/admin/posts/new/', note: '新建' },
    { title: '草稿箱', href: '/admin/?state=draft', note: '文章管理' },
    ...Array.from(document.querySelectorAll<HTMLAnchorElement>('.desk-group a'), a => ({
      title: a.textContent!.trim(), href: a.getAttribute('href')!,
      note: a.closest('.desk-group')!.querySelector('span')!.textContent!.trim(),
    })),
    { title: '改稿', href: '/admin/?state=work', note: '待发布' },
    { title: '定时发布', href: '/admin/?state=scheduled', note: '文章管理' },
    ...[['identity', '基本信息'], ['navigation', '导航菜单'], ['pages', '自定义页面'],
      ['binding', '自动装帧'], ['reading', '阅读排版'], ['health', '系统状态'], ['history', '设置历史']]
      .map(([id, title]) => ({ title, href: '/admin/settings/#' + id, note: '站点设置' })),
  ];

  let active = -1;
  let options: HTMLAnchorElement[] = [];
  let timer: number | undefined;
  let request: AbortController | undefined;
  let composing = false;
  function stop() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
  }
  function highlight(index: number, scroll = true) {
    if (!options[index]) return;
    options[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const option = options[active];
    option.setAttribute('aria-selected', 'true');
    field.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
  function render(items: DeskLink[], message: string, preserve = false) {
    const prev = preserve && options[active]?.getAttribute('href');
    const priorScroll = results.scrollTop;
    field.removeAttribute('aria-activedescendant');
    active = -1;
    options = items.map(({ title, href, note }, index) => {
      const a = document.createElement('a');
      a.href = href;
      a.id = 'quick-option-' + index;
      a.tabIndex = -1;
      a.setAttribute('role', 'option');
      a.setAttribute('aria-selected', 'false');
      const name = document.createElement('span');
      name.textContent = title;
      const label = document.createElement('small');
      label.textContent = note;
      a.append(name, label);
      a.onclick = event => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (a.href === location.href) event.preventDefault();
        dialog.close();
      };
      return a;
    });
    results.replaceChildren(...options);
    results.scrollTop = preserve ? priorScroll : 0;
    status.textContent = message;
    highlight(Math.max(0, options.findIndex(a => a.getAttribute('href') === prev)), false);
  }

  async function find(q: string, places: DeskLink[]) {
    const controller = request = new AbortController();
    try {
      const res = await fetch('/api/admin/quick-find/?' + new URLSearchParams({ q }), { signal: controller.signal });
      if (!res.ok) throw new Error(String(res.status));
      const { items, total }: { items: DeskLink[]; total: number } = await res.json();
      if (controller.signal.aborted) return;
      if (total > items.length) items.push({
        title: `查看全部 ${total} 篇文章`, href: '/admin/?' + new URLSearchParams({ q }), note: '文章管理',
      });
      render([...places, ...items], places.length || total ? `${places.length} 个入口 · ${total} 篇文章` : '没有匹配项', true);
    } catch (err) {
      if (!controller.signal.aborted) status.textContent = err instanceof Error && err.message === '401'
        ? '登录已过期，请重新登录' : '文章查找失败，后台入口仍可使用';
    }
  }
  function update() {
    stop();
    const q = field.value.trim();
    if (!q) {
      render(links, '快速查找');
      return;
    }
    const places = matchQuickLinks(links, q);
    render(places, '正在查找文章…');
    timer = window.setTimeout(() => void find(q, places), 180);
  }
  function open() {
    if (document.querySelector('dialog[open]')) return;
    field.value = '';
    composing = false;
    dialog.showModal();
    field.focus({ preventScroll: true });
    update();
  }
  button.onclick = open;
  button.disabled = false;
  dialog.querySelector<HTMLButtonElement>('[data-quick-close]')!.onclick = () => dialog.close();
  dialog.addEventListener('close', stop);
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  };
  field.addEventListener('compositionstart', () => { composing = true; stop(); });
  field.addEventListener('compositionend', () => { composing = false; update(); });
  field.oninput = () => { if (!composing) update(); };
  field.onkeydown = event => {
    if (composing || event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); dialog.close(); return; }
    if (event.key === 'Enter') { event.preventDefault(); options[active]?.click(); return; }
    if (!options.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    highlight((active + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length);
  };
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey ||
      !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    // 正文编辑器内保留原有的插入链接快捷键。
    if (event.target instanceof Element && event.target.closest('.cm-editor,[contenteditable=true],[data-body]')) return;
    if (!dialog.open && document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (dialog.open) dialog.close();
    else open();
  });
}
