import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  applyStore, decodeBackup, encodeBackup, fingerprint, listBackups, readBackup, readStore, storePaths, validName,
} from '../scripts/content-store.mjs';
import { mergePlan, syncContent } from '../scripts/sync.mjs';
import { resolveConfig } from '../scripts/publish.mjs';
import { GET, POST } from '../src/pages/api/admin/backup';
import { createSessionToken, SESSION_COOKIE } from '../src/lib/auth/session';

let root: string, dir: string, remote: string;
const save = async (base: string, name: string, text: string) => {
  await mkdir(path.dirname(path.join(base,name)),{recursive:true});
  await writeFile(path.join(base,name),text);
};
const file = 'posts/test.md';
const title = '---\ntitle: 文章\ncategory: 技术\ndate: 2020-01-01\n---\n';
beforeEach(async()=>{
  root=await mkdtemp(path.join(os.tmpdir(),'rainy-store-'));
  dir=path.join(root,'local');
  remote=path.join(root,'cloud');
  await save(dir,file,title);
  await mkdir(remote);
  for (const key of ['BLOG_UPLOADS_DIR','BLOG_POSTS_DIR','BLOG_SHELF_DISPLAY','BLOG_SHELF_LAYOUT']) vi.stubEnv(key,'');
  vi.stubEnv('CONTENT_DIR',dir);
  vi.stubEnv('SESSION_SECRET','s'.repeat(64));
  vi.stubEnv('SITE_URL','https://example.test');
});
afterEach(async()=>{
  vi.unstubAllEnvs();
  await rm(root,{recursive:true,force:true});
});

const config=()=>resolveConfig({CONTENT_DIR:dir,DEPLOY_HOST:'cloud.test',DEPLOY_CONTENT_DIR:'/var/lib/rainy',DEPLOY_APP_DIR:'/opt/rainy'});
async function transport(_cfg: unknown, mode: string, expected?: string, data?: Buffer) {
  const store=storePaths(remote);
  if(mode==='export') return encodeBackup(await readStore(store,false));
  const applied=await applyStore(store,await decodeBackup(data!,false),expected!,false);
  return Buffer.from(JSON.stringify(applied));
}
const sync = (choices=new Map(),apply=true)=>syncContent(config(),{transport,apply,choices});
function ctx(data?: FormData, auth=true, origin='https://example.test') {
  const url=new URL('https://example.test/api/admin/backup/');
  const request=new Request(url,{method:data?'POST':'GET',body:data,headers:{
    origin,host:url.host,cookie:auth?SESSION_COOKIE+'='+createSessionToken('tester'):'',
  }});
  return {request,url} as Parameters<typeof GET>[0];
}

describe('完整备份和回退',()=>{
  it('覆盖标准数据、改稿和历史，排除凭据、缓存和其他文件',async()=>{
    for(const key of ['posts/notes/a.md','working/test.json','site.json','gallery.json','shelf-layout.json','shelf-display.json','featured.json',
      'artwork/cma-136510.jpg','uploads/1-abcdef.png','uploads/previews/1-abcdef.png.webp','.history/snapshots/test/2026T01--save.md',
      '.history/trash/test--2027.md','.history/config-snapshots/gallery/1700000000000-91d28604-e86e-4091-b611-4ed34dd736cd.json']) await save(dir,key,key);
    for(const key of ['.env','keys/admin.pem','.git/config','posts/.env','posts/.git/x.md','posts/node_modules/x.md','uploads/secret.txt','.rainy-sync/state.json']) await save(dir,key,'secret');
    const before=await readStore(storePaths(dir));
    expect(before.size).toBe(14);
    const packed=await encodeBackup(before);
    expect(gunzipSync(packed).toString()).not.toContain(Buffer.from('secret').toString('base64'));
    expect(fingerprint(await decodeBackup(packed))).toBe(fingerprint(before));
    const next=storePaths(remote);
    await applyStore(next,await decodeBackup(packed),fingerprint(new Map()));
    expect(fingerprint(await readStore(next))).toBe(fingerprint(before));
    expect((await readStore(next,false)).size).toBe(11);
  });
  it('拒绝越界、设备名、损坏、重复和非白名单路径',async()=>{
    for (const name of ['.env','posts/../outside.md','posts/.git/secret.md','posts/a\\b.md','posts/con.md','../site.json','posts/x.md:ads','uploads/other.exe','artwork/1.html','working/../../test.json']) {
      expect(validName(name),name).toBe(false);
    }
    const packed=await encodeBackup(await readStore(storePaths(dir)));
    const parsed=JSON.parse(gunzipSync(packed).toString());
    const invalid=(value:unknown)=>decodeBackup(gzipSync(JSON.stringify(value)));
    await expect(invalid({...parsed,entries:[...parsed.entries,...parsed.entries]})).rejects.toThrow(/重复/);
    parsed.entries[0][1]='bad';
    await expect(invalid(parsed)).rejects.toThrow(/校验/);
    await expect(decodeBackup(Buffer.from('broken'))).rejects.toThrow();
  });
  it('两端文件名仅大小写或 Unicode 规范化不同，预览阶段即阻止合并',async()=>{
    for (const [a,b] of [[file,'posts/Test.md'],['posts/é.md','posts/e\u0301.md']]) {
      const local=new Map([[a,Buffer.from('甲')]]);
      const cloud=new Map([[b,Buffer.from('乙')]]);
      const merged=new Map([...local,...cloud]);
      expect(()=>mergePlan(local,cloud)).toThrow(/重名/);
      await expect(encodeBackup(merged)).rejects.toThrow(/重名/);
      await expect(applyStore(storePaths(remote),merged,fingerprint(new Map()))).rejects.toThrow(/重名/);
    }
    expect((await readStore(storePaths(remote))).size).toBe(0);
    expect(await listBackups(storePaths(remote))).toHaveLength(0);
    expect(validName('posts/aux/notes.md')).toBe(false);
    expect(validName('posts/Keys/notes.md')).toBe(false);
  });
  it('恢复需鉴权，同源、预览后版本和实际备份必须一致，成功前创建回退点',async()=>{
    expect((await GET(ctx(undefined,false))).status).toBe(401);
    const response=await GET(ctx());
    expect(response.headers.get('cache-control')).toContain('no-store');
    const data=new FormData();
    data.set('file',new File([await response.arrayBuffer()],'site.rainy.gz'));
    data.set('action','preview');
    expect((await POST(ctx(data,false))).status).toBe(401);
    expect((await POST(ctx(data,true,'https://other.test'))).status).toBe(403);
    await save(dir,file,'修改版');
    await save(dir,'posts/extra.md','额外正文');
    const first=await (await POST(ctx(data))).json();
    expect(first.changes).toEqual([{name:file,action:'update'}]);
    data.set('mode','replace');
    data.set('current',first.current);data.set('target',first.target);
    data.set('action','restore');data.set('confirm','restore');
    expect((await POST(ctx(data))).status).toBe(409);
    data.set('action','preview');
    const second=await (await POST(ctx(data))).json();
    expect(second.changes).toContainEqual({name:'posts/extra.md',action:'remove'});
    data.set('target',second.target);data.set('action','restore');
    await save(dir,file,'新改动');
    expect((await POST(ctx(data))).status).toBe(409);
    await save(dir,file,'修改版');
    const result=await (await POST(ctx(data))).json();
    expect(result.count).toBe(2);
    expect(await readFile(path.join(dir,file),'utf8')).toBe(title);
    const checkpoint=await decodeBackup(await readBackup(storePaths(dir),result.backup));
    expect(checkpoint.get('posts/extra.md').toString()).toBe('额外正文');
    expect(checkpoint.get(file).toString()).toBe('修改版');
    expect(await listBackups(storePaths(dir))).toHaveLength(1);
  });
});

describe('三方内容同步',()=>{
  it('只读预览，初次合并、云端编辑、本机编辑、冲突选择和删除保护', async()=>{
    await save(remote,'uploads/123-abcdef.gif','云端独有');
    await save(remote,'.history/trash/cloud--2026.md','云端历史');
    await save(dir,'.history/trash/local--2026.md','本地历史');
    await sync(new Map(),false);
    expect((await readStore(storePaths(remote))).has(file)).toBe(false);
    expect(await listBackups(storePaths(remote))).toHaveLength(0);
    await sync();
    expect((await readStore(storePaths(dir))).has('uploads/123-abcdef.gif')).toBe(true);
    expect((await readStore(storePaths(dir))).has('.history/trash/cloud--2026.md')).toBe(false);
    expect((await readStore(storePaths(remote))).has('.history/trash/local--2026.md')).toBe(false);
    await save(remote,file,'云端改');
    await save(dir,'gallery.json','{"items":[]}');
    await sync();
    expect(await readFile(path.join(dir,file),'utf8')).toBe('云端改');
    expect(await readFile(path.join(remote,'gallery.json'),'utf8')).toBe('{"items":[]}');
    await save(dir,file,'本地又改');await save(remote,file,'云端又改');
    await expect(sync()).rejects.toThrow(/暂停/);
    expect(await readFile(path.join(remote,file),'utf8')).toBe('云端又改');
    await sync(new Map([[file,'cloud']]));
    expect(await readFile(path.join(dir,file),'utf8')).toBe('云端又改');
    await unlink(path.join(dir,file));
    await expect(sync()).rejects.toThrow(/暂停/);
    await sync(new Map([[file,'local']]));
    expect((await readStore(storePaths(remote))).has(file)).toBe(false);
    expect((await sync()).length).toBe(0);
  });
  it('首轮同名冲突不会覆盖，云端在传输期间修改会中止覆盖',async()=>{
    await save(remote,file,'旧云端');
    const a=await readStore(storePaths(dir)), b=await readStore(storePaths(remote));
    expect(mergePlan(a,b).conflicts).toHaveLength(1);
    await expect(sync()).rejects.toThrow(/暂停/);
    await save(remote,file,'新云端');
    await expect(applyStore(storePaths(remote),a,fingerprint(b),false)).rejects.toThrow(/变更/);
    expect(await readFile(path.join(remote,file),'utf8')).toBe('新云端');
  });
});
