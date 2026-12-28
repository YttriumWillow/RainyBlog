import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertRevision, commitEdit, createArticle, discardWorking, readEditor, restoreArticle, RevisionConflict } from '../src/lib/content/working';
import { getPost, loadPosts, scanPosts, resetPostCache } from '../src/lib/content/posts';
import { listSnapshots } from '../src/lib/content/history';
import { postSchema } from '../src/lib/content/schema';
import { emptyForm, parsePostForm, toFormValues } from '../src/lib/admin/form';
import { chinaToday, parseSchedule, isListed, lastChange, localTime } from '../src/lib/content/publication';

let dir: string;
const now = '2027-01-01T15:55:00Z';
const later = '2027-01-01T16:01:00Z';
const draft = (title = '原文', fields = {}) => ({
  data: postSchema.parse({ title, date: '2026-12-21', category: '随笔', tags: ['hello'], ...fields }),
  body: '正文 ' + title, fileName: 'alpha',
});
const change = async (title: string, fields = {}) =>
  commitEdit('alpha', (await readEditor('alpha')).revision, draft(title, fields));
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'rainy-publication-'));
  vi.stubEnv('CONTENT_DIR', dir);
  vi.stubEnv('BLOG_POSTS_DIR', '');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  await mkdir(path.join(dir,'posts'));
  resetPostCache();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(dir, {recursive:true, force:true});
});

describe('发布闸门与独立改稿', () => {
  it('北京时间跨日，未来日期和精确预约在列表及直链同步生效', async () => {
    expect(chinaToday()).toBe('2027-01-01');
    await createArticle(draft('明天', { date: '2027-01-02' }));
    await createArticle({ ...draft('预约', {publishAt: later}), fileName:'beta' });
    expect(await loadPosts()).toHaveLength(0);
    expect(await getPost('alpha')).toBeUndefined();
    expect(await getPost('beta')).toBeUndefined();
    expect(await loadPosts({drafts:true})).toHaveLength(2);
    vi.setSystemTime(new Date('2027-01-01T16:00:00Z'));
    expect((await loadPosts()).map(p=>p.id)).toEqual(['alpha']);
    vi.setSystemTime(new Date(later));
    expect((await getPost('beta'))?.data.title).toBe('预约');
  });
  it('未列出仅凭直链，私密和草稿只能由后台读取', async () => {
    for (const [id, fields] of [['secret',{visibility:'private'}],['link',{visibility:'unlisted'}],['draft',{draft:true}]] as const)
      await createArticle({...draft(id,fields),fileName:id});
    expect(await loadPosts()).toEqual([]);
    expect((await getPost('link'))?.id).toBe('link');
    for (const id of ['secret','draft']) {
      expect(await getPost(id)).toBeUndefined();
      expect(await getPost(id,{drafts:true})).toBeDefined();
    }
  });
  it('工作副本不碰原文，重复编辑、撤销、还原、正式发布可追踪',async () => {
    await createArticle({...draft(),extra:{cover:'/images/test.jpg',custom:7}});
    const initial = await readEditor('alpha');
    expect((await change('改稿一',{draft:true})).staged).toBe(true);
    await change('改稿二',{draft:true});
    expect((await readEditor('alpha')).text).toBe(initial.text);
    expect((await getPost('alpha'))?.data.title).toBe('原文');
    expect((await readEditor('alpha')).work?.data.title).toBe('改稿二');
    await discardWorking('alpha',(await readEditor('alpha')).revision);
    const snap = (await listSnapshots('alpha')).find(s=>s.reason === 'previous-edit')!;
    await restoreArticle('alpha',snap.id,(await readEditor('alpha')).revision);
    expect((await readEditor('alpha')).work?.data.title).toBe('改稿一');
    expect((await getPost('alpha'))?.body).not.toContain('改稿');
    await change('定稿');
    const final = await readEditor('alpha');
    expect(final.live.data.title).toBe('定稿');
    expect(final.live.extra).toMatchObject({cover:'/images/test.jpg',custom:7});
    expect(final.work).toBeNull();
    expect(final.live.data.createdAt).toEqual(initial.live.data.createdAt);
    expect(lastChange(final.live.data)).toBe(Date.now());
  });
  it('两个相同版本并发提交最多成功一个，草稿也校验',async()=>{
    await createArticle(draft());
    const {revision}=await readEditor('alpha');
    const saves=await Promise.allSettled(['甲','乙'].map(title=>commitEdit('alpha',revision,draft(title,{draft:true}))));
    expect(saves.filter(s=>s.status==='fulfilled')).toHaveLength(1);
    await expect(assertRevision('alpha',revision)).rejects.toThrow(RevisionConflict);
    expect((await getPost('alpha'))?.data.title).toBe('原文');
  });
  it('定时改稿到点时只替换一次并快照，重启不影响', async () => {
    await createArticle(draft());
    await change('新版',{publishAt:later});
    expect((await getPost('alpha'))?.data.title).toBe('原文');
    resetPostCache();
    vi.setSystemTime(new Date(later));
    const views = await Promise.all([getPost('alpha'),getPost('alpha')]);
    expect(views.map(v=>v?.data.title)).toEqual(['新版','新版']);
    expect((await listSnapshots('alpha')).filter(s=>s.reason==='before-scheduled')).toHaveLength(1);
    expect((await readEditor('alpha')).work).toBeNull();
  });
  it('外部改动后，预约暂停且不可静默保存，可手工合并',async()=>{
    await createArticle(draft());
    await change('改稿',{publishAt:later});
    const target=path.join(dir,'posts/alpha.md');
    await writeFile(target,(await readFile(target,'utf8')).replace('原文','外部改动'));
    vi.setSystemTime(new Date(later));
    const scanned=await scanPosts();
    expect(scanned.problems[0].message).toContain('暂停');
    expect(scanned.posts[0].data.title).toBe('外部改动');
    const current=await readEditor('alpha');
    await expect(commitEdit('alpha',current.revision,draft('普通'))).rejects.toThrow(RevisionConflict);
    await commitEdit('alpha',current.revision,draft('手动合并'),true);
    expect((await getPost('alpha'))?.data.title).toBe('手动合并');
  });
  it('空文件名回退，日期输入、预约过期及重新编辑',async()=>{
    await expect(createArticle({...draft(),fileName:'aux'})).rejects.toThrow(/保留文件名/);
    const result=await createArticle({...draft('hello'),fileName:''});
    expect(result.id).toBe('2026-12-21-hello');
    expect(parseSchedule('2027-02-30T00:00')).toBeNull();
    expect(localTime(new Date(later))).toBe('2027-01-02T00:01');
    const form={...emptyForm(),category:'技术',title:'预约',publishAt:'2027-01-02T00:01'};
    const parsed=parsePostForm(form);
    expect(parsed.ok).toBe(true);
    if(parsed.ok) {
      expect(isListed(parsed.data)).toBe(false);
      expect(toFormValues(parsed.data,'内容').publishAt).toBe(form.publishAt);
    }
    expect(parsePostForm({...form,publishAt:'2020-01-02T00:00'}).ok).toBe(false);
  });
});
