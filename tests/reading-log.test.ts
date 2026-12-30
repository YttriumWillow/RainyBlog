import { describe, it, expect } from 'vitest';
import {
  decodeMark, locateBlock, readingLog, readState, readLabel, isSavedKey, type ReadingMark,
} from '../src/lib/reading-log';
import { parsePrefs, recentBook } from '../src/lib/archive-wall/shelf-preferences';

const mid: ReadingMark = { percent: 64, block: 6, offset: .4, token: 8032, at: 2 };
function sample() {
  const data = new Map<string, string>();
  const storage = {
    get length() { return data.size; },
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k,v); },
    removeItem: (k: string) => { data.delete(k); },
    key: (i: number) => [...data.keys()][i] ?? null,
  };
  return { data, storage, log: readingLog(storage) };
}

describe('本机阅读书签', () => {
  it('稍后读与阅读记录分开管理，可以跨标签页同步', () => {
    const { log, data } = sample();
    expect(log.saveForLater('甲/乙', true)).toBe(true);
    expect(isSavedKey([...data.keys()][0], '甲/乙')).toBe(true);
    expect(isSavedKey([...data.keys()][0], '甲')).toBe(false);
    log.set('甲/乙', mid);
    log.clear();
    expect(log.saved('甲/乙')).toBe(true);
    expect(log.hasRecords()).toBe(false);
    expect(log.saveForLater('甲/乙', false)).toBe(true);
    expect(log.saved('甲/乙')).toBe(false);
    expect(readingLog(null).saveForLater('甲', true)).toBe(false);
  });
  it('重读更新当前进度，保留初次读完时间，区别最近一本与最近未读完的书', () => {
    const { log } = sample();
    log.set('a', { ...mid, percent: 100 });
    log.set('a', { ...mid, percent: 38, at: 12 });
    log.set('b', { ...mid, percent: 100, at: 20 });
    const marks = log.list(['a','b']);
    expect(marks.get('a')).toMatchObject({ completedAt: 2, percent: 38, at: 12 });
    expect(recentBook(marks)).toBe('b');
    expect(recentBook(marks, true)).toBe('a');
    expect(recentBook(log.list(['b']), true)).toBeUndefined();
    expect(log.set('a')).toBe(true);
    expect(log.get('a')).toBeUndefined();
  });
  it('未选择或偏好损坏时从第一格开始，纸张声默认关闭', () => {
    for (const raw of [null, '[', 'null', '{"start":"invalid","sound":"false"}']) {
      expect(parsePrefs(raw)).toEqual({ start: 'first', sound: false, lowPower: false });
    }
    expect(parsePrefs('{"start":"bay","sound":true}')).toEqual({ start:'bay', sound:true, lowPower:false });
    expect(parsePrefs('{"lowPower":true}').lowPower).toBe(true);
    expect(parsePrefs('{"lowPower":"false"}').lowPower).toBe(false);
    expect(parsePrefs('{"start":"book"}').start).toBe('book');
  });
  it('仅返回当前书架里的进度，支持中文、保留字和旧文章 ID', () => {
    const { log } = sample();
    expect(log.get('未读')).toBeUndefined();
    for (const id of ['诗歌', '__proto__', '诗歌/春日', '已下架']) expect(log.set(id,mid)).toBe(true);
    expect(log.list(['诗歌', '__proto__', '诗歌/春日', '新书']).size).toBe(3);
    expect(log.set('诗歌')).toBe(true);
    expect(log.get('诗歌')).toBeUndefined();
    expect(log.get('诗歌/春日')).toEqual(mid);
    expect(log.get('__proto__')).toEqual(mid);
  });
  it('已读、在读与未读的标记和操作相符', () => {
    expect(readState()).toBe('unread');
    expect(readState(mid)).toBe('reading');
    expect(readLabel(mid)).toBe('继续阅读 · 64%');
    expect(readState({ ...mid, percent: 100 })).toBe('finished');
    expect(readLabel({ ...mid, percent: 100 })).toBe('再读一遍');
  });
  it('清空阅读记录不会移除草稿、视角和其他应用的数据', () => {
    const { log, data } = sample();
    log.visit('one');
    for (const k of ['one','two','three']) log.set(k,mid);
    const retained = ['rainy-blog:recovery:draft','shelf-view','rainy:reading:v2:one','theme'];
    for (const k of retained) data.set(k,'keep');
    expect(log.last()).toBe('one');
    expect(log.hasRecords()).toBe(true);
    expect(log.clear()).toBe(true);
    expect([...data.keys()]).toEqual(retained);
    expect(log.last()).toBe('');
    expect(log.hasRecords()).toBe(false);
  });
  it('正文增删和重复段落优先定位最近的同文段落，找不到才退回百分比', () => {
    expect(locateBlock(mid, [8032, 2, 8032, 3, 7, 5, 1, 8032])).toBe(7);
    expect(locateBlock(mid, [1, 2, 3])).toBe(-1);
  });
  it('忽略损坏、过长、越界以及字段类型异常的记录', () => {
    for (const raw of ['null',null,'[','"x"','[]', 'x'.repeat(513)]) expect(decodeMark(raw)).toBeUndefined();
    for (const changes of [{percent:101},{offset:2},{percent:'7'},{token:-1},{block:2.5},{at:0}]) {
      expect(decodeMark(JSON.stringify({ ...mid,...changes }))).toBeUndefined();
    }
  });
  it('禁用或写满浏览器存储时不阻止阅读，也不虚报已保存', () => {
    const { storage } = sample();
    const blocked = () => { throw new Error('access denied'); };
    for (const log of [readingLog(null),readingLog({...storage,getItem:blocked,setItem:blocked,removeItem:blocked})]) {
      expect(log.get('id')).toBeUndefined();
      expect(log.set('id',mid)).toBe(false);
      expect(log.last()).toBe('');
      expect(log.visit('id')).toBe(false);
    }
  });
});
