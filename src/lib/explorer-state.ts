/**
 * 列表页筛选的"纯逻辑"部分：状态长什么样、怎么按状态筛、怎么写回 URL。
 *
 * 这个文件不碰 DOM、不读文件，所以页面（服务端渲染首屏）和浏览器（交互时筛选）
 * 可以共用同一份规则 —— 不会出现"刷新之后结果不一样"。
 */

/** 清单里的一篇文章：服务端和浏览器之间传递的最小形状 */
export interface PostEntry {
  id: string;
  title: string;
  url: string;
  /** YYYY-MM-DD */
  date: string;
  year: number;
  category: string;
  series?: string;
  volume?: number;
  tags: string[];
  description: string;
  words: number;
}

export interface ExplorerState {
  /** 关键词：匹配标题、摘要、标签、分类 */
  q: string;
  /** 年份；空串表示不限 */
  year: string;
  /** 分类；空串表示不限 */
  cat: string;
  /** 标签；空串表示不限 */
  tag: string;
  series?: string;
  /** new（默认）| old | title | volume */
  sort: string;
}

export const DEFAULT_STATE: ExplorerState = { q: '', year: '', cat: '', tag: '', sort: 'new' };

/**
 * 读出当前状态：查询参数优先，没写的用路由带来的默认值。
 * （例：旧的标签链接仍可通过 ?tag=物理 覆盖原筛选）
 */
export function readState(params: URLSearchParams, defaults: Partial<ExplorerState> = {}): ExplorerState {
  const pick = (key: string, fallback = '') => params.get(key) ?? fallback;
  const series = pick('series', defaults.series ?? '');
  return {
    q: pick('q', defaults.q ?? ''),
    year: pick('year', defaults.year ?? ''),
    cat: pick('cat', defaults.cat ?? ''),
    tag: pick('tag', defaults.tag ?? ''),
    ...(series ? { series } : {}),
    sort: pick('sort', defaults.sort ?? (series ? 'volume' : 'new')) || 'new',
  };
}

/** 状态 → 查询字符串（空的条件不写进 URL） */
export function stateToQuery(state: ExplorerState): string {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.year) params.set('year', state.year);
  if (state.cat) params.set('cat', state.cat);
  if (state.tag) params.set('tag', state.tag);
  if (state.series) params.set('series', state.series);
  if (state.sort && state.sort !== (state.series ? 'volume' : 'new')) params.set('sort', state.sort);
  const query = params.toString();
  return query ? '?' + query : '';
}

/**
 * 筛选 + 排序。
 * 关键词、年份、分类、标签之间是"且"的关系；每组内部是单选（由状态本身保证）。
 */
export function filterPosts(posts: PostEntry[], state: ExplorerState): PostEntry[] {
  const q = state.q.trim().toLowerCase();
  const year = state.year ? Number(state.year) : null;

  const matched = posts.filter((post) => {
    if (year !== null && post.year !== year) return false;
    if (state.cat && post.category !== state.cat) return false;
    if (state.tag && !post.tags.includes(state.tag)) return false;
    if (state.series && post.series !== state.series) return false;
    if (q) {
      const haystack = [post.title, post.description, post.tags.join(' '), post.category, post.series]
        .join('\n')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const sorted = [...matched];
  if (state.sort === 'old') sorted.sort((a, b) => a.date.localeCompare(b.date));
  else if (state.sort === 'title') sorted.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  else if (state.sort === 'volume') sorted.sort((a, b) =>
    Number(!a.series) - Number(!b.series) ||
    (a.series ?? '').localeCompare(b.series ?? '', 'zh-CN', { numeric: true }) ||
    (a.volume ?? 0) - (b.volume ?? 0) || b.date.localeCompare(a.date));
  else sorted.sort((a, b) => b.date.localeCompare(a.date));
  return sorted;
}

/** 统计每个取值的文章数（chip 上显示的数字）：keyOf 决定按什么分组 */
export function countBy(
  posts: PostEntry[],
  keyOf: (post: PostEntry) => string[],
): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const post of posts) {
    for (const value of keyOf(post)) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count }));
}
