import { hashString } from './shelf/random';

/** 只存文章 ID 和位置。正文、标题、搜索词都不写入本机记录。 */
export interface ReadingMark {
  percent: number;
  block: number;
  token: number;
  offset: number;
  at: number;
  /** 重读时仍保留首次读完的时间，旧版记录可以直接读取。 */
  completedAt?: number;
}

const prefix = 'rainy:reading:v1:';
const lastBay = 'rainy:last-bay:v1';
const keyFor = (id: string) => prefix + encodeURIComponent(id);
const savedPrefix = 'rainy:saved:v1:';
const savedKey = (id: string) => savedPrefix + encodeURIComponent(id);
export const isSavedKey = (key: string | null, id?: string) =>
  key === null || (id === undefined ? key.startsWith(savedPrefix) : key === savedKey(id));
export const affectsMark = (key: string | null, id: string) => key === null || key === keyFor(id);
export const isReadingKey = (key: string | null) => key === null || key === lastBay || key.startsWith(prefix);
export const readState = (mark?: ReadingMark) => !mark ? 'unread' : mark.percent === 100 ? 'finished' : 'reading';
export const readLabel = (mark?: ReadingMark) => !mark ? '阅读全文' :
  mark.percent === 100 ? '再读一遍' : `继续阅读 · ${mark.percent}%`;

export function decodeMark(raw: string | null): ReadingMark | undefined {
  if (!raw || raw.length > 512) return;
  try {
    const { percent, block, token, offset, at, completedAt } = JSON.parse(raw);
    if (Number.isInteger(percent) && percent >= 1 && percent <= 100 &&
        Number.isSafeInteger(block) && block >= 0 && Number.isInteger(token) && token >= 0 && token <= 0xffffffff &&
        Number.isFinite(offset) && offset >= 0 && offset <= 1 && Number.isSafeInteger(at) && at > 0) {
      const base = { percent, block, token, offset, at };
      return Number.isSafeInteger(completedAt) && completedAt > 0 && completedAt <= at
        ? { ...base, completedAt } : base;
    }
  } catch { /* 旧版或已损坏的记录按未读处理 */ }
}

export function readingLog(storage: Pick<Storage,'getItem'|'setItem'|'removeItem'|'length'|'key'> | null) {
  function get(id: string) {
    try { return decodeMark(storage?.getItem(keyFor(id)) ?? null); } catch { return; }
  }
  function write(key: string, value?: string) {
    if (!storage) return false;
    try {
      if (value === undefined) storage.removeItem(key);
      else storage.setItem(key, value);
      return true;
    } catch { return false; }
  }
  return {
    get,
    set(id: string, mark?: ReadingMark) {
      if (!mark) return write(keyFor(id));
      const old = get(id);
      const completedAt = old?.completedAt ?? (old?.percent === 100 ? old.at : mark.percent === 100 ? mark.at : undefined);
      return write(keyFor(id), JSON.stringify({ ...mark, completedAt }));
    },
    saved(id: string) {
      try { return storage?.getItem(savedKey(id)) === '1'; } catch { return false; }
    },
    saveForLater(id: string, on: boolean) { return write(savedKey(id), on ? '1' : undefined); },
    list(ids: Iterable<string>) {
      const found = new Map<string,ReadingMark>();
      for (const id of ids) {
        const mark = get(id);
        if (mark) found.set(id, mark);
      }
      return found;
    },
    last() {
      try { return storage?.getItem(lastBay) ?? ''; } catch { return ''; }
    },
    visit(id: string) { return write(lastBay, id); },
    hasRecords() {
      if (!storage) return false;
      try {
        for (let i = storage.length - 1; i >= 0; --i) {
          const key = storage.key(i);
          if (key && isReadingKey(key)) return true;
        }
      } catch { /* 受限浏览器没有可管理的记录 */ }
      return false;
    },
    clear() {
      if (!storage) return false;
      try {
        for (let i = storage.length - 1; i >= 0; --i) {
          const key = storage.key(i);
          if (key && isReadingKey(key)) storage.removeItem(key);
        }
        return true;
      } catch { return false; }
    },
  };
}

export function localReading() {
  try { return readingLog(window.localStorage); } catch { return readingLog(null); }
}

export function blockToken(node: Element) {
  const image = node.querySelector('img');
  const text = (node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160);
  return hashString(node.tagName + ':' + (text || image?.getAttribute('src') || ''));
}

/** 同一段文字有多处时，取离上次段号最近的一处。找不到时由阅读器按比例恢复。 */
export function locateBlock(mark: ReadingMark, tokens: number[]) {
  let best = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === mark.token && (best < 0 || Math.abs(mark.block - i) < Math.abs(mark.block - best))) best = i;
  }
  return best;
}
