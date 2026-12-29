type Fields = { category: string; tags: string[] };
type Count = { live: number; work: number };

/** 每篇文章只遍历一次，重复标签按一篇计。 */
export function taxonomyIndex(rows: (Fields & { work?: Fields })[], order: string[]) {
  const categories = new Map<string, Count>();
  const tags = new Map<string, Count>();
  const positions = new Map(order.map((key, i) => [key, i]));
  const compare = new Intl.Collator('zh-CN').compare;
  function add(target: Map<string, Count>, key: string, source: keyof Count) {
    const count = target.get(key) ?? { live:0, work:0 };
    count[source]++;
    target.set(key,count);
  }
  function index(data: Fields, source: keyof Count) {
    add(categories, data.category, source);
    for (const name of new Set(data.tags)) add(tags, name, source);
  }
  for (const row of rows) {
    index(row, 'live');
    if (row.work) index(row.work, 'work');
  }
  return {
    categories: [...categories.keys()].sort((a, b) =>
      (positions.get(a) ?? order.length) - (positions.get(b) ?? order.length) || compare(a,b)),
    tags: [...tags.keys()].sort(compare),
    count: (type:'category'|'tag', name:string) => (type === 'category' ? categories : tags).get(name)!,
  };
}
