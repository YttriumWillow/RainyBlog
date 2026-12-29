import { describe, expect, it, vi, afterEach } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  storePaths, storeIndex, readStore, readSelection, readEdit, listEdits, commitEdit, reverseEdit,
  checkEdit, MAX_BACKUP,
} from '../scripts/content-store.mjs';
import { mediaReferences, transformMedia } from '../src/lib/admin/media';
import { textEntry } from '../src/lib/admin/transaction';
import sharp from 'sharp';

let tmp = '';
async function example() {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'rainy-edits-'));
  const store = storePaths(tmp);
  await mkdir(path.join(tmp,'posts'));
  await mkdir(path.join(tmp,'uploads'));
  await writeFile(path.join(tmp,'posts','one.md'),'编辑之前');
  return store;
}
afterEach(async () => {
  vi.unstubAllEnvs();
  if (tmp) { await rm(tmp,{recursive:true,force:true}); tmp = ''; }
});

describe('批量操作只撤销受影响文件', () => {
  it('图库大于整站打包上限时仍能修改分类，撤销也不会打包所有图片', async () => {
    const store = await example();
    const image = path.join(tmp,'uploads','10000-abcdef.jpg');
    await writeFile(image,'original');
    await truncate(image,MAX_BACKUP+1);
    await expect(readStore(store)).rejects.toThrow('上限');
    const read = async () => readSelection(store,await storeIndex(store),textEntry);
    const before = await read();
    const next = new Map(before);
    next.set('posts/one.md',Buffer.from('新内容'));
    next.set('shelf-display.json',Buffer.from('{}'));
    const result = await commitEdit(store,before,next,'taxonomy');
    expect((await listEdits(store))).toEqual([result.backup]);
    const edit = await readEdit(store,result.backup);
    expect(edit.after.size).toBe(2);
    expect(edit.previous.size).toBe(1);
    await writeFile(path.join(tmp,'posts','two.md'),'后来添加的内容');
    const updated = await read();
    await commitEdit(store,updated,reverseEdit(updated,edit),'undo');
    expect((await read()).get('posts/two.md')!.toString()).toBe('后来添加的内容');
    expect((await read()).get('posts/one.md')!.toString()).toBe('编辑之前');
    expect((await read()).has('shelf-display.json')).toBe(false);
    expect((await storeIndex(store)).get('uploads/10000-abcdef.jpg')!.size).toBe(MAX_BACKUP+1);
  });
  it('防止覆盖新文件或后续编辑，拒绝损坏的撤销记录', async () => {
    const store = await example();
    const before = await readStore(store);
    const next = new Map(before);
    next.delete('posts/one.md');
    next.set('posts/two.md', Buffer.from('二'));
    const result = await commitEdit(store,before,next,'media');
    const edit = await readEdit(store,result.backup);
    const current = await readStore(store);
    const unexpected = new Map(current).set('posts/one.md',Buffer.from('新建同名文章'));
    expect(()=>reverseEdit(unexpected,edit)).toThrow('改动');
    expect(()=>reverseEdit(new Map(current).set('posts/two.md',Buffer.from('改稿')),edit)).toThrow('改动');
    expect(()=>checkEdit(new Map([['posts/TWO.md',{}]]),new Map(),next)).toThrow('同名');
    await expect(readEdit(store,'../posts/one.md')).rejects.toThrow('编号');
    const file=path.join(tmp,'.rainy-edits',result.backup!);
    const bytes=await readFile(file);
    bytes[bytes.length-1] ^= 1;
    await writeFile(file,bytes);
    await expect(readEdit(store,result.backup)).rejects.toThrow('校验');
  });
  it('只替换本站图片，保留其他站点碰巧同名的资源', async () => {
    vi.stubEnv('SITE_URL','https://example.test');
    const a='/uploads/1789999999999-abcdef.png', b='/uploads/1789999999998-abcdef.png';
    const png=await sharp({create:{width:8,height:8,channels:3,background:'#fff'}}).png().toBuffer();
    const files = new Map([[a.slice(1),png],[b.slice(1),png],['posts/one.md',Buffer.from(
      '![外站](https://elsewhere.test'+a+')\n![本站](https://example.test'+a+'?preview=1)\n![图片]('+a+')')]]);
    expect(mediaReferences(new Map([['posts/one.md',Buffer.from('![外站](https://elsewhere.test'+a+')')]])).has(a)).toBe(false);
    const result=await transformMedia(files,{kind:'replace',sources:[a],replacement:b});
    const text=result.get('posts/one.md')!.toString();
    expect(text).toContain('https://elsewhere.test'+a);
    expect(text).toContain('https://example.test'+b+'?preview=1');
    expect(text).toContain('![图片]('+b+')');
  });
});
