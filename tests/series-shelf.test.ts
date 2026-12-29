import { describe, expect, it } from 'vitest';
import { createDefaultShelfDisplayConfig } from '../src/lib/archive-wall/display';
import { arrangeLibrary, makeScene, type ShelfEntry } from '../src/lib/archive-wall/library';
import { naturalBinding } from '../src/lib/archive-wall/binding';
import { searchPosts } from '../src/lib/content/search';
import { postSchema } from '../src/lib/content/schema';

const entry = (n:number, series?:string, volume?:number): ShelfEntry => ({
  id:'id'+n, title:'第'+n+'篇', date:'2026-01-'+String(n).padStart(2,'0'), category:'手记',
  words:300*n, series, volume,
});
const shelf = (entries:ShelfEntry[], density=5, overrides={}) => arrangeLibrary(
  { entries, order:{}, categories:[], binding: { ...naturalBinding, density } },
  { ...createDefaultShelfDisplayConfig(), ...overrides },
).bays;
const ids = (entries: ReturnType<typeof shelf>) => entries.map(b => b.volumes.map(v => v.entry.id));

describe('丛书自动陈列', () => {
  it('按卷序聚拢，保持短丛书完整并使前台与立体预览共用同一卷号', () => {
    const entries = [entry(1), entry(5,'江南',3), entry(2,'江南',1), entry(6), entry(3,'江南',2), entry(7)];
    const bays = shelf(entries);
    expect(ids(bays)).toEqual([['id1','id2','id3','id5'],['id6','id7']]);
    const volumes = bays[0].volumes.slice(1);
    for (const { visual } of volumes) {
      expect(visual).toMatchObject({ heightPct:88, tilt:'none', tone:volumes[0].visual.tone, trim:'lines' });
    }
    expect(makeScene(bays).bays[0].labels.slice(1).map(b=>b.series?.number)).toEqual([1,2,3]);
  });
  it('跨分类只统一编号，不擅自移动分类，手动顺序和单本装帧仍优先', () => {
    const entries = [entry(3,'星图',3), entry(4), entry(2,'星图'), {...entry(1,'星图'), category:'漫游'}];
    const bays = shelf(entries, 5, {
      categories:['手记','漫游'], order:{手记:['id3','id4','id2']}, books:{id3:{height:'short',tone:'jiang'}},
    });
    expect(ids(bays)).toEqual([['id3','id4','id2'],['id1']]);
    expect(bays[0].volumes[0].visual).toMatchObject({ heightPct:72, tone:'jiang' });
    expect(bays[0].volumes[2].series?.number).toBe(2);
    expect(bays[1].volumes[0].series?.number).toBe(1);
    expect(ids(shelf(entries,5,{categories:['手记','漫游'], sort:{手记:'words'}}))[0]).toEqual(['id4','id3','id2']);
  });
  it('不同密度、单书和超长系列均无空格、重复、丢卷或超容量', () => {
    for (let count = 1; count <= 35; count++) {
      const items = Array.from({length:count}, (_,n)=>entry(n+1,n%7===4?undefined:'卷'+Math.floor(n/13)));
      for (const size of [3,4,5,6,7]) {
        const bays = shelf(items,size);
        expect(bays).toHaveLength(Math.ceil(count/size));
        expect(bays.every(b=>b.volumes.length>0&&b.volumes.length<=size)).toBe(true);
        expect(ids(bays).flat().sort()).toEqual(items.map(i=>i.id).sort());
      }
    }
  });
  it('全文搜索同时匹配系列名与正文关键词', () => {
    const sample = {id:'a',data:postSchema.parse({ title:'风', date:'2023-01-01', category:'手记', series:'南国见闻' }),
      body:'清晨的海岸。',filePath:'a.md',sourceHash:'a',mtimeMs:1,size:10};
    expect(searchPosts([sample],'南国 海岸').map(p=>p.id)).toEqual(['a']);
    expect(searchPosts([sample],'南国 冬日')).toHaveLength(0);
  });
});
