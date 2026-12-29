import type { APIRoute } from 'astro';
import { MAX_BACKUP, entryStamp, readEntry, readSelection, storeIndex } from '../../../../scripts/content-store.mjs';
import { withContentLock } from '../../../../scripts/content-lock.mjs';
import { mediaItems, previewImage, thumbnailImage, transformMedia, trashPrefix } from '../../../lib/admin/media';
import { fail, transaction, textEntry } from '../../../lib/admin/transaction';
import { requireAdminApi } from '../../../lib/auth/guard';
import { siteStore } from '../../../lib/content/backup';
import { isUpload } from '../../../lib/images';
import { museumSource } from '../../../lib/gallery';

// 限制同时进行的解码，并合并对同一缩略图的并发请求。
const thumbnails = new Map<string,{expires:number; data:Promise<Buffer>}>();
let decoding=0;
const waiting:Array<()=>void> = [];
async function decodeThumbnail(read:()=>Promise<Buffer>) {
  if(decoding>=4) await new Promise<void>(resolve=>waiting.push(resolve));
  else decoding++;
  try { return await thumbnailImage(await read()); }
  finally {
    const next=waiting.shift();
    if(next) next(); else decoding--;
  }
}

export const POST: APIRoute = ({request}) => transaction(request, 'media', transformMedia);
export const GET: APIRoute = async ({request,url}) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  try {
    const store=siteStore();
    const thumb=url.searchParams.get('thumb');
    if(thumb!==null) {
      const upload=isUpload(thumb);
      const builtin=/^\/gallery\/cma-\d+\.jpg$/.test(thumb) && !!museumSource(thumb);
      const trashed=url.searchParams.get('trashed')==='1';
      if((!upload&&!builtin) || (trashed&&!upload)) return new Response(null,{status:404});
      const name=thumb.slice('/uploads/'.length);
      const read=async()=>{
        if(trashed) return readEntry(store,trashPrefix+name);
        if(builtin) return readEntry(store,'artwork/'+thumb.slice('/gallery/'.length));
        return readEntry(store,'uploads/'+name);
      };
      // 回收站项目可能随时恢复或清除，不缓存其内容。
      let data:Promise<Buffer>;
      if(trashed) data=decodeThumbnail(read);
      else {
        const original = builtin ? 'artwork/'+thumb.slice('/gallery/'.length) : 'uploads/'+name;
        const version = await entryStamp(store,original);
        if (!version) return new Response(null,{status:404});
        const key=JSON.stringify([store.root,original,version]);
        const cached=thumbnails.get(key);
        if(cached && cached.expires>Date.now()) data=cached.data;
        else {
          if(thumbnails.size>=256) thumbnails.delete(thumbnails.keys().next().value!);
          data=decodeThumbnail(read);
          thumbnails.set(key,{expires:Date.now()+30_000,data});
          void data.catch(()=>{ if(thumbnails.get(key)?.data===data) thumbnails.delete(key); });
        }
      }
      try {
        return new Response(new Uint8Array(await data),{headers:{'content-type':'image/webp',
          'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
      } catch { return new Response(null,{status:404}); }
    }
    const trash=url.searchParams.get('trash');
    if(trash!==null) {
      const data=isUpload(trash) && await readEntry(store,trashPrefix+trash.slice('/uploads/'.length)).catch(()=>null);
      if(!data) return new Response(null,{status:404});
      const preview=await previewImage(data);
      return new Response(new Uint8Array(preview.data),{headers:{'content-type':'image/webp','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
    }
    const {index,files}=await withContentLock(store.root, async()=>{
      // 只取现行内容和图片回收站。文章快照与旧预览图不参与引用分析。
      const index = await storeIndex(store,true,(name:string) =>
        name !== 'uploads/previews' && (!name.startsWith('.history/') || name === '.history/media-trash'));
      return { index, files:await readSelection(store,index,textEntry,true) };
    });
    const items=await mediaItems(files, index.keys(), key=>readEntry(store,key), index, store.root);
    const totalBytes=items.reduce((n,b)=>n+b.bytes,0);
    return Response.json({items,totalBytes,limit:MAX_BACKUP},
      {headers:{'cache-control':'private, no-store'}});
  }catch(error){return fail(error);}
};
