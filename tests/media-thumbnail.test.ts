import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';

const isolated=vi.hoisted(()=>({root:''}));
vi.mock('../src/lib/content/backup',()=>({
  siteStore:()=>({root:isolated.root,locations:{
    uploads:path.join(isolated.root,'uploads'),artwork:path.join(isolated.root,'artwork'),
    '.history':path.join(isolated.root,'.history'),
  }}),
  refreshContent:()=>{},
}));
vi.mock('../src/lib/auth/guard',()=>({
  requireAdminApi:(request:Request)=>request.headers.has('x-test-auth')?null:new Response(null,{status:401}),
  assertSameOrigin:()=>null,
}));
import { GET } from '../src/pages/api/admin/media';

const src='/uploads/123456789-abcdef.png';
async function request(thumb:string,auth=true,trashed=false) {
  const url=new URL('http://localhost/api/admin/media/');
  url.searchParams.set('thumb',thumb);
  if(trashed) url.searchParams.set('trashed','1');
  const req=new Request(url,{headers:auth?{'x-test-auth':'1'}:{}});
  return GET({request:req,url} as Parameters<typeof GET>[0]);
}
beforeAll(async()=>{
  isolated.root=await mkdtemp(path.join(os.tmpdir(),'rainy-thumb-test-'));
  for(const dir of ['uploads','artwork','.history/media-trash']) await mkdir(path.join(isolated.root,dir),{recursive:true});
  const image=await sharp({create:{width:900,height:450,channels:3,background:'#446688'}}).png().toBuffer();
  await writeFile(path.join(isolated.root,'uploads',path.basename(src)),image);
  await writeFile(path.join(isolated.root,'.history/media-trash',path.basename(src)),image);
  await writeFile(path.join(isolated.root,'artwork','cma-103244.jpg'),await sharp(image).jpeg().toBuffer());
});
afterAll(async()=>{if(isolated.root) await rm(isolated.root,{recursive:true,force:true});});

describe('admin thumbnails',()=>{
  it('requires authentication and rejects unknown or unsafe paths',async()=>{
    expect((await request(src,false)).status).toBe(401);
    for(const invalid of ['/uploads/../secret.png','/gallery/cma-999999999.jpg','/etc/passwd','https://example.org/a.png'])
      expect((await request(invalid)).status).toBe(404);
    expect((await request('/gallery/cma-103244.jpg',true,true)).status).toBe(404);
  });
  it('serves small WebP for original-only uploads, museum works and trash',async()=>{
    for(const [source,trashed] of [[src,false],['/gallery/cma-103244.jpg',false],[src,true]] as const) {
      const response=await request(source,true,trashed);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/webp');
      if(trashed) expect(response.headers.get('cache-control')).toContain('no-store');
      const metadata=await sharp(Buffer.from(await response.arrayBuffer())).metadata();
      expect(metadata).toMatchObject({width:240,height:120,format:'webp'});
    }
  });
  it('invalidates a cached thumbnail when the original is replaced or removed', async () => {
    const other='/uploads/123456789-eeeeee.png';
    const target=path.join(isolated.root,'uploads',path.basename(other));
    const paint=(width:number)=>sharp({create:{width,height:160,channels:3,background:'#ff0000'}}).png().toBuffer();
    await writeFile(target,await paint(100));
    expect((await request(other)).status).toBe(200);
    await writeFile(target,await paint(140));
    const response=await request(other);
    expect((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).width).toBe(140);
    await unlink(target);
    expect((await request(other)).status).toBe(404);
  });
});
