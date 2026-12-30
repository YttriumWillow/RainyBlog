import { describe, expect, it } from 'vitest';
import { countText, findTrigger, imageMarkdown, makeCommand, searchPosts, templateInsertion, wikiLink, writingTemplates } from '../src/lib/admin/studio-logic';
import { applyTag, suggestTags } from '../src/lib/admin/tag-suggestions';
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
  it('appends the four templates with their own sections while preserving every existing character', () => {
    const body = '\n现有的 **正文**  ';
    expect(Object.values(writingTemplates).map(template => template.label)).toEqual(['技术笔记','随笔','算法题解','读书笔记']);
    const algorithm = templateInsertion(body, 'algorithm');
    expect(body + algorithm.text).toContain(body + '\n\n## 题目与约束');
    expect(algorithm.text.slice(algorithm.cursor)).toMatch(/^\n## 解题思路/);
    expect(templateInsertion('已有正文\n\n', 'reading').text).toMatch(/^## 书目信息/);
    expect(templateInsertion('已有正文\n', 'essay').text).toMatch(/^\n## 缘起/);
    expect(templateInsertion('', 'technical').text).toMatch(/^## 背景与目标/);
  });
  it('suggests matching existing tags for the active token and excludes the other selected tags', () => {
    const value = '读书，Type、前端';
    expect(suggestTags(value, 7, ['前端', '读书', 'TypeScript', 'OtherType'])).toEqual(['TypeScript', 'OtherType']);
    expect(applyTag(value, 7, 'TypeScript').value).toBe('读书，TypeScript、前端');
    expect(applyTag('读书, 前', 5, '前端')).toEqual({ value: '读书, 前端, ', caret: 8 });
    expect(suggestTags('TypeScript, ', 12, ['typescript', '算法'])).toEqual(['算法']);
  });
});
