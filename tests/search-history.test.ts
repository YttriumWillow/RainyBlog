import { describe, expect, it } from 'vitest';
import { searchHistoryAction, searchHistoryUrl } from '../src/lib/content/search-history';

describe('搜索历史', () => {
  it('仅对提交和翻页生成地址，保留中文及特殊字符', () => {
    const first = searchHistoryUrl('中文 & C++');
    const next = searchHistoryUrl('中文 & C++', 2);
    expect(new URL(next, 'https://example.test').searchParams.get('q')).toBe('中文 & C++');
    expect(searchHistoryUrl('')).toBe('/search/');
    expect(searchHistoryAction('/search/', first, true)).toBe('replace');
    expect(searchHistoryAction('/search/', first, false)).toBe('push');
    expect(searchHistoryAction(first, first, false)).toBe('none');
    expect(searchHistoryAction(first, next, false)).toBe('push');
    expect(searchHistoryAction(next, searchHistoryUrl('新词'), false)).toBe('push');
  });
});
