import { isScheduled, isListed, localTime } from '../content/publication';
import type { Post } from '../content/posts';
import type { PostData } from '../content/schema';

export const pageSize = 24;
export const filters = {
  all: '全部', published: '已公开', draft: '草稿', work: '改稿', scheduled: '定时', unlisted: '仅链接', private: '私密',
};
export type Status = keyof typeof filters;
type Working = { data: PostData; conflict: boolean };
export type Row = {
  terms: string; states: Status[]; category: string; updated: number; date: number;
};

export function describe(post:Post, work?:Working, now = Date.now()): Row {
  const { data } = post;
  const states:Status[] = ['all'];
  if (data.draft) states.push('draft');
  else if (isScheduled(data,now)) states.push('scheduled');
  else if (isListed(data,now)) states.push('published');
  else states.push(data.visibility === 'private' ? 'private' : 'unlisted');
  if (work) {
    states.push('work');
    if (!work.conflict && isScheduled(work.data,now) && !states.includes('scheduled')) states.push('scheduled');
  }
  const modified = (p:PostData) => (p.updatedAt ?? p.createdAt ?? p.date).getTime();
  const keywords = (p:PostData) => [p.title, p.category, p.series, ...p.tags];
  return {
    terms:[post.id,...keywords(data),...(work ? keywords(work.data) : [])].join(' ').toLowerCase(),
    category:data.category, states, date:data.date.getTime(),
    updated:work ? Math.max(modified(data),modified(work.data)) : modified(data),
  };
}

export function rowDate(row:Row, sort:CatalogQuery['sort']) {
  return sort === 'updated'
    ? localTime(new Date(row.updated)).slice(0,10)
    : new Date(row.date).toISOString().slice(0,10);
}

export function catalogQuery(params:URLSearchParams) {
  const state = params.get('state') ?? '';
  const page = Number(params.get('page'));
  return {
    q:(params.get('q') ?? '').trim().slice(0,160),
    category:params.get('category') ?? '',
    state:Object.hasOwn(filters,state) ? state as Status : 'all' as Status,
    sort:params.get('sort') === 'updated' ? 'updated' as const : 'date' as const,
    page:Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}
export type CatalogQuery = ReturnType<typeof catalogQuery>;

export function catalogParams(query:CatalogQuery) {
  const params = new URLSearchParams();
  if (query.q) params.set('q',query.q);
  if (query.category) params.set('category',query.category);
  if (query.state !== 'all') params.set('state',query.state);
  if (query.sort !== 'date') params.set('sort',query.sort);
  if (query.page>1) params.set('page',String(query.page));
  return params;
}

export function catalogUrl(query:CatalogQuery, postId?:string) {
  const path = postId ? '/admin/posts/' + encodeURIComponent(postId) + '/' : '/admin/';
  const params = catalogParams(query);
  return path + (params.size ? '?' + params : '');
}

export function pageOf<T extends Row>(rows:T[], query:CatalogQuery) {
  const terms = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  const counts = {all:0,published:0,draft:0,work:0,scheduled:0,unlisted:0,private:0};
  const hits = rows.filter(row => {
    if (query.category && row.category !== query.category) return false;
    if (!terms.every(word => row.terms.includes(word))) return false;
    for (const key of row.states) counts[key]++;
    return row.states.includes(query.state);
  }).sort((a,b)=>b[query.sort]-a[query.sort] || b.date-a.date);
  const pages = Math.max(1,Math.ceil(hits.length/pageSize));
  const page = Math.min(pages, query.page);
  return { counts, total:hits.length, page, pages, items:hits.slice((page-1)*pageSize,page*pageSize) };
}
