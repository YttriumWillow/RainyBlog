import { describe, expect, it } from 'vitest';
import { canTrackReaderPosition, readerPercent, takeReaderIntent } from '../src/lib/reader';
import { decodeReaderPreferences } from '../src/lib/reader-preferences';
import type { ReadingMark } from '../src/lib/reading-log';

describe('reader entry and progress', () => {
  it('consumes reader navigation flags while keeping the chapter and other parameters', () => {
    const url = new URL('https://example.test/posts/book/?a=1&reread=1&resume=1#第一章');
    expect(takeReaderIntent(url)).toEqual({ reread: true, resume: false });
    expect(url.search).toBe('?a=1');
    expect(decodeURIComponent(url.hash)).toBe('#第一章');
    expect(takeReaderIntent(url)).toEqual({ reread: false, resume: false });
  });

  it('opens an explicitly linked chapter without automatically restoring the bookmark', () => {
    const chapter = new URL('https://example.test/posts/book/?resume=1#chapter');
    expect(takeReaderIntent(chapter).resume).toBe(false);
    expect(chapter.search).toBe('');
    expect(takeReaderIntent(new URL('https://example.test/posts/book/?resume=1')).resume).toBe(true);
  });

  it('requires actual scrolling to replace a completed bookmark during an explicit reread', () => {
    const finished: ReadingMark = { percent: 100, at: 1, block: 12, token: 0, offset: 1 };
    expect(canTrackReaderPosition(finished, false, true)).toBe(false);
    expect(canTrackReaderPosition(finished, true, false)).toBe(false);
    expect(canTrackReaderPosition(finished, true, true)).toBe(true);
    expect(canTrackReaderPosition({ ...finished, percent: 42, completedAt: 1 }, false, true)).toBe(true);
  });

  it('measures only the body and caps unfinished positions below completion', () => {
    expect(readerPercent({ top: 350, bottom: 2350, height: 2000 }, 800, 175)).toBe(0);
    expect(readerPercent({ top: -825, bottom: 1175, height: 2000 }, 800, 175)).toBe(50);
    expect(readerPercent({ top: -1201, bottom: 799, height: 2000 }, 800, 175)).toBe(100);
    expect(readerPercent({ top: 0, bottom: 0, height: 0 }, 800, 175)).toBe(0);
  });
});

describe('reader preferences', () => {
  it('recovers valid choices independently and discards malformed or unknown values', () => {
    expect(decodeReaderPreferences('{"size":"large","leading":2,"measure":"wide","paper":"unknown"}'))
      .toEqual({ size: 'large', leading: 'default', measure: 'wide', paper: 'default' });
    for (const raw of [null, 'null', '{}', '{broken', 'x'.repeat(257)]) {
      expect(decodeReaderPreferences(raw)).toEqual({ size: 'default', leading: 'default', measure: 'default', paper: 'default' });
    }
  });
});
