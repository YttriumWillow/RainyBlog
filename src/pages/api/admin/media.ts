import type { APIRoute } from 'astro';
import { MAX_BACKUP, readEntry, readSelection, storeIndex } from '../../../../scripts/content-store.mjs';
import { withContentLock } from '../../../../scripts/content-lock.mjs';
import { mediaItems, previewImage, transformMedia, trashPrefix } from '../../../lib/admin/media';
import { fail, transaction, textEntry } from '../../../lib/admin/transaction';
import { requireAdminApi } from '../../../lib/auth/guard';
import { siteStore } from '../../../lib/content/backup';
import { isUpload } from '../../../lib/images';

export const POST: APIRoute = ({request}) => transaction(request, 'media', transformMedia);
export const GET: APIRoute = async ({request,url}) => {
  const denied = requireAdminApi(request);
  if (denied) return denied;
  try {
    const store=siteStore();
    const trash=url.searchParams.get('trash');
    if(trash!==null) {
      const data=isUpload(trash) && await readEntry(store,trashPrefix+trash.slice('/uploads/'.length)).catch(()=>null);
      if(!data) return new Response(null,{status:404});
      const preview=await previewImage(data);
      return new Response(new Uint8Array(preview.data),{headers:{'content-type':'image/webp','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
    }
    const {index,files}=await withContentLock(store.root, async()=>{
      const index = await storeIndex(store);
      return { index, files:await readSelection(store,index,textEntry) };
    });
    const items=await mediaItems(files, index.keys(), key=>readEntry(store,key));
    const totalBytes=items.reduce((n,b)=>n+b.bytes,0);
    return Response.json({items,totalBytes,limit:MAX_BACKUP},
      {headers:{'cache-control':'private, no-store'}});
  }catch(error){return fail(error);}
};
