/**
 * 传统搜索：按关键词给文章打分、排序、生成带高亮的摘要。
 *
 * 规模假设：几百篇以内，直接线性扫描全文就够了；
 * 上千篇再考虑建索引（那就不是这个文件的事了）。
 *
 * 打分规则（多词时要求"每个词都命中"，分数相加）：
 *   标题   3 分
 *   标签 / 分类 / 系列 2 分
 *   摘要   2 分
 *   正文   1 分
 */
import { postUrl } from '../posts';
import type { Post } from './posts';

export interface SearchResult {
  id: string;
  title: string;
  url: string;
  /** YYYY-MM-DD */
  date: string;
  category: string;
  tags: string[];
  /** 带 <mark> 高亮的 HTML 片段（其余部分已转义） */
  snippet: string;
  score: number;
}

export interface SearchResponse {
  query: string;
  total: number;
  results: SearchResult[];
  page: number;
  pageSize: number;
  totalPages: number;
}

export const SEARCH_PAGE_SIZE = 30;

export function parseSearchPage(value: string | null): number {
  if (!value || !/^\d+$/.test(value)) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function searchUrl(query: string, page = 1): string {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (page > 1) params.set('page', String(page));
  const suffix = params.toString();
  return '/search/' + (suffix ? '?' + suffix : '');
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 把 Markdown 原文粗略地压成一段能读的纯文本（只用于摘要显示） */
export function plain(body: string): string {
  // 保留代码里的标识符、运算符和标点，以便搜索代码时显示命中内容。
  const parts = body.split(/(^[ \t]{0,3}(?:```|~~~)[^\n]*\n[\s\S]*?^[ \t]{0,3}(?:```|~~~)[^\n]*$|`[^`\n]+`)/gm);
  return parts.map((part, index) => {
    if (index % 2) {
      if (part.startsWith('`') && !part.startsWith('```')) return part.slice(1, -1);
      return part.replace(/^[^\n]*\n/, '').replace(/\n[ \t]{0,3}(?:```|~~~)[^\n]*$/, '');
    }
    return part
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/[*~]/g, '');
  }).join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 把一段文字里命中的词包上 <mark>。
 * 先把命中的区间找出来、合并重叠，再一段一段拼：每一段都先转义，再拼 <mark>，
 * 这样正文里的 <script> 之类只会显示成文字，不会被当成标签。
 */
function highlight(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (const term of terms) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(term, from);
      if (at < 0) break;
      ranges.push([at, at + term.length]);
      from = at + term.length;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);

  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }

  let out = '';
  let cursor = 0;
  for (const [start, end] of merged) {
    out += escapeHtml(text.slice(cursor, start)) + '<mark>' + escapeHtml(text.slice(start, end)) + '</mark>';
    cursor = end;
  }
  return out + escapeHtml(text.slice(cursor));
}

/** 截一段 80 字左右的摘要，落在第一个命中处附近 */
export function makeSnippet(body: string, terms: string[], width = 80): string {
  const text = plain(body);
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const index = lower.indexOf(term);
    if (index >= 0 && (at < 0 || index < at)) at = index;
  }
  if (at < 0) return escapeHtml(text.slice(0, width));

  // 命中处前面留三分之一、后面留三分之二，这样能看出上下文
  const start = Math.max(0, at - Math.floor(width / 3));
  const slice = text.slice(start, start + width);
  const head = start > 0 ? '…' : '';
  const tail = start + width < text.length ? '…' : '';
  return head + highlight(slice, terms) + tail;
}

export function searchPosts(posts: Post[], query: string, limit = 30): SearchResult[] {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (terms.length === 0) return [];

  const results: SearchResult[] = [];
  for (const post of posts) {
    const title = post.data.title.toLowerCase();
    const description = (post.data.description ?? '').toLowerCase();
    const category = post.data.category.toLowerCase();
    const tags = post.data.tags.map((tag) => tag.toLowerCase());
    const series = post.data.series?.toLowerCase();
    const body = post.body.toLowerCase();

    let score = 0;
    let matchedAll = true;
    for (const term of terms) {
      let hit = 0;
      if (title.includes(term)) hit += 3;
      if (tags.some((tag) => tag.includes(term)) || category.includes(term) || series?.includes(term)) hit += 2;
      if (description.includes(term)) hit += 2;
      if (body.includes(term)) hit += 1;
      // "且"：有一个词哪里都没命中，这篇就不要
      if (hit === 0) {
        matchedAll = false;
        break;
      }
      score += hit;
    }
    if (!matchedAll) continue;

    results.push({
      id: post.id,
      title: post.data.title,
      url: postUrl(post),
      date: post.data.date.toISOString().slice(0, 10),
      category: post.data.category,
      tags: post.data.tags,
      snippet: makeSnippet(post.body, terms),
      score,
    });
  }

  // 分数高的在前；同分的按日期新的在前
  results.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return results.slice(0, limit);
}

/** 先计算全部命中，再分页。超出范围时显示最后一页。 */
export function searchPage(posts: Post[], query: string, requestedPage = 1): SearchResponse {
  const matches = searchPosts(posts, query, Infinity);
  const total = matches.length;
  const totalPages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  const page = Math.min(totalPages, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
  return {
    query,
    total,
    page,
    pageSize: SEARCH_PAGE_SIZE,
    totalPages,
    results: matches.slice((page - 1) * SEARCH_PAGE_SIZE, page * SEARCH_PAGE_SIZE),
  };
}
