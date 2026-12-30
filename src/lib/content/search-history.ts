/** 搜索预览不写历史，只有提交或翻页才建立可返回的地址。 */
export function searchHistoryUrl(query: string, page = 1): string {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (page > 1) params.set('page', String(page));
  return '/search/' + (params.size ? '?' + params.toString() : '');
}

export function searchHistoryAction(current: string, target: string, replaceInitial: boolean): 'none' | 'replace' | 'push' {
  return current === target ? 'none' : replaceInitial ? 'replace' : 'push';
}
