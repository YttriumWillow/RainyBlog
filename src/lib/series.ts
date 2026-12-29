export interface SeriesEntry { id: string; series?: string; volume?: number; date: string }
export interface SeriesNumber { name: string; number: number; index: number; count: number }

/** 手动指定的卷号先占位。缺号和重复号按日期和文件名补入空位，永远不改文章。 */
export function numberSeries(entries: SeriesEntry[]) {
  const groups = new Map<string, SeriesEntry[]>();
  for (const entry of entries) {
    const name = entry.series?.trim();
    if (!name) continue;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(entry);
  }
  const result = new Map<string, SeriesNumber>();
  for (const [name, volumes] of groups) {
    volumes.sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const reserved = new Map<number, SeriesEntry>();
    const missing: SeriesEntry[] = [];
    for (const v of volumes) {
      if (v.volume && !reserved.has(v.volume)) reserved.set(v.volume,v);
      else missing.push(v);
    }
    let free = 1;
    for (const v of missing) {
      while (reserved.has(free)) free++;
      reserved.set(free++,v);
    }
    [...reserved].sort(([a],[b])=>a-b).forEach(([number,entry],index)=>{
      result.set(entry.id,{name,number,index,count:volumes.length});
    });
  }
  return result;
}

/** 只在同一分类内聚拢丛书。第一本出现的位置决定整组位置。 */
export function collateSeries<T extends {id:string}>(entries:T[], numbers:Map<string,SeriesNumber>):T[] {
  const sets = new Map<string,T[]>();
  const ordered:T[][] = [];
  for (const entry of entries) {
    const meta = numbers.get(entry.id);
    if (!meta) {ordered.push([entry]);continue;}
    if (!sets.has(meta.name)) {
      const set:T[] = [];
      sets.set(meta.name,set);
      ordered.push(set);
    }
    sets.get(meta.name)!.push(entry);
  }
  for (const set of sets.values()) set.sort((a,b) => numbers.get(a.id)!.number - numbers.get(b.id)!.number);
  return ordered.flat();
}

/** 相邻书脊共享波纹端点。正视、书墙和 WebGL 使用同一条曲线。 */
export function seriesCurve(index:number) {
  const phase = (index % 6) * Math.PI / 3;
  const y = (t:number) => 6 + Math.sin(phase + t * Math.PI / 3) * 4;
  const d = (t:number) => Math.cos(phase + t * Math.PI / 3) * 4 * Math.PI / 9;
  return [y(0), y(0)+d(0), y(1)-d(1), y(1)].map(n=>Number(n.toFixed(3)));
}
export function seriesPath(index:number) {
  const [a,b,c,d] = seriesCurve(index);
  return `M0 ${a} C 33.33 ${b} 66.67 ${c} 100 ${d}`;
}
