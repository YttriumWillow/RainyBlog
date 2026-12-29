/**
 * 列表页的浏览器端筛选（渐进增强）。
 *
 * 没有这个脚本时，页面上的一切也都成立：chip 是链接，关键词是一个普通表单。
 * 有了它之后：chip 变成按钮，点一下就在内存里重新筛一遍，不刷新页面，
 * 同时把条件写回地址栏（刷新或把链接发给别人，服务器会按同样的条件渲染）。
 */
import { filterPosts, stateToQuery, type ExplorerState, type PostEntry } from './explorer-state';
import { onPage } from './page';

onPage('[data-explorer]', initExplorer);

function initExplorer(root: HTMLElement, signal: AbortSignal) {
  const form = root.querySelector<HTMLFormElement>('[data-explorer-form]')!;
  const input = form.querySelector<HTMLInputElement>('[name="q"]')!;
  const sort = form.querySelector<HTMLSelectElement>('[name="sort"]')!;
  const submit = form.querySelector<HTMLButtonElement>('[data-explorer-submit]')!;
  const list = root.querySelector<HTMLElement>('[data-explorer-list]')!;
  const count = root.querySelector<HTMLElement>('[data-explorer-count]')!;

  // ---------- chip：链接 → 按钮 ----------
  // 链接是给"没有 JS"和"还没点过"的人用的；脚本跑起来之后它们就不该再跳转页面。
  const chips = [...root.querySelectorAll<HTMLElement>('[data-chip]')].map((link) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = link.className;
    // 里面只有标签文字和一个计数，是服务器渲染出来的已转义内容
    button.innerHTML = link.innerHTML;
    button.dataset.chip = link.dataset.chip;
    button.dataset.value = link.dataset.value ?? '';
    button.setAttribute('aria-pressed', link.hasAttribute('data-active') ? 'true' : 'false');
    link.replaceWith(button);
    return button;
  });

  /** 某一组里现在按下的是哪一个（没有就返回空串 = 不限） */
  const pressed = (group: string) =>
    chips.find((chip) => chip.dataset.chip === group && chip.getAttribute('aria-pressed') === 'true')
      ?.dataset.value ?? '';

  const state: ExplorerState = {
    q: input.value,
    year: pressed('year'),
    cat: pressed('cat'),
    tag: pressed('tag'),
    series: pressed('series'),
    sort: sort.value,
  };

  // ---------- 清单：第一次交互时才去取 ----------
  let posts: PostEntry[] | null = null;
  let etag = '';
  let pending: Promise<PostEntry[]> | null = null;

  function loadPosts(): Promise<PostEntry[]> {
    // ??=：并发的几次点击只发一次请求
    pending ??= fetch('/posts.json', { signal, headers: etag ? { 'if-none-match': etag } : {} }).then(
      async (res) => {
        if (res.status === 304 && posts) return posts;
        if (!res.ok) throw new Error('清单请求失败：' + res.status);
        const data = (await res.json()) as { posts: PostEntry[] };
        etag = res.headers.get('etag') ?? '';
        return data.posts;
      },
    );
    return pending;
  }

  // ---------- 重绘 ----------
  function toNode(post: PostEntry): HTMLElement {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.className = 'post-list__link';
    link.href = post.url;

    const time = document.createElement('time');
    time.className = 'post-list__date';
    time.dateTime = post.date;
    time.textContent = post.date;

    const title = document.createElement('span');
    title.className = 'post-list__title';
    title.textContent = post.title;
    if (post.series) {
      const part = document.createElement('small');
      part.textContent = post.series + ' · 第 ' + post.volume + ' 卷';
      title.append(part);
    }

    const meta = document.createElement('span');
    meta.className = 'post-list__meta';
    meta.textContent = post.category;

    link.append(time, title, meta);
    if (post.description) {
      const desc = document.createElement('p');
      desc.className = 'post-list__desc';
      desc.textContent = post.description;
      link.append(desc);
    }
    li.append(link);
    return li;
  }

  function render(items: PostEntry[], total: number): void {
    const nodes = items.map(toNode);
    if (nodes.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'explorer__empty';
      empty.textContent = '没有符合条件的文章。';
      nodes.push(empty);
    }
    list.replaceChildren(...nodes);
    const filtered = Boolean(state.q || state.year || state.cat || state.tag || state.series);
    count.textContent = filtered
      ? `筛选出 ${items.length} 篇（共 ${total} 篇）`
      : `共 ${total} 篇`;
  }

  function syncUrl(): void {
    const next = location.pathname + stateToQuery(state);
    if (next !== location.pathname + location.search) history.replaceState(history.state, '', next);
  }

  async function apply(): Promise<void> {
    syncUrl();
    try {
      posts ??= await loadPosts();
    } catch {
      if (signal.aborted) return;
      pending = null;
      count.textContent = '筛选用不了：文章清单没取到（刷新页面试试）';
      return;
    }
    render(filterPosts(posts, state), posts.length);
  }

  // ---------- 事件 ----------
  for (const chip of chips) {
    chip.addEventListener('click', () => {
      const group = chip.dataset.chip as 'year' | 'cat' | 'tag' | 'series';
      const value = chip.dataset.value ?? '';
      // 单选：同一组里只允许一个按下；再点一次已经按下的那个 = 取消
      const off = chip.getAttribute('aria-pressed') === 'true' && value !== '';
      for (const other of chips) {
        if (other.dataset.chip !== group) continue;
        const active = off ? !other.dataset.value : other === chip;
        other.setAttribute('aria-pressed', String(active));
      }
      state[group] = off ? '' : value;
      if (group === 'series') {
        if (state.series) sort.value = state.sort = 'volume';
        else if (state.sort === 'volume') sort.value = state.sort = 'new';
      }
      void apply();
    });
  }

  // 关键词：打字时停 120 毫秒再筛，边打边筛不会卡
  let timer: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener('abort', () => clearTimeout(timer));
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.q = input.value;
      void apply();
    }, 120);
  });

  sort.addEventListener('change', () => {
    state.sort = sort.value;
    void apply();
  });

  // 回车提交表单：不要真的提交，留在本页筛
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearTimeout(timer);
    state.q = input.value;
    void apply();
  });

  // 筛选是即时的，"筛选"按钮用不上了
  submit.hidden = true;
}
