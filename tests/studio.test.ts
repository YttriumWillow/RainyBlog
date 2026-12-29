import { describe, expect, it } from 'vitest';
import { countText, findTrigger, imageMarkdown, makeCommand, searchPosts, wikiLink } from '../src/lib/admin/studio-logic';
describe('studio', () => {
  it('counts Chinese characters and words', () => {
    expect(countText('你好 hello world')).toEqual({ count: 4, minutes: 1 });
  });
  it('detects wiki and slash triggers before the cursor', () => {
    expect(findTrigger('abc [[标题', 8)).toEqual({ kind: 'wiki', query: '标题', from: 4 });
    expect(findTrigger('abc\n/bo', 7)).toEqual({ kind: 'slash', query: 'bo', from: 4 });
    expect(findTrigger('https://example', 15)).toBeNull();
  });
  it('wraps selection and starts block commands on a new line', () => {
    expect(makeCommand('bold', '文字', false)).toEqual({ text: '**文字**', start: 2, end: 4 });
    expect(makeCommand('quote', '文字', false).text).toBe('\n> 文字');
  });
  it('searches public posts and formats links', () => {
    const post = { id: 'rain', title: '雨天', url: '/posts/rain/' };
    expect(searchPosts([post], 'RAIN')).toEqual([post]);
    expect(searchPosts([post], '雪')).toEqual([]);
    expect(wikiLink(post)).toBe('[[rain|雨天]]');
    expect(imageMarkdown('[图].png', '/uploads/a.png')).toBe('![图.png](/uploads/a.png)');
  });
});
