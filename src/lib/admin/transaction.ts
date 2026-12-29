import { affectedImages, mediaReferences } from './media';
import { changes, checkEdit, commitEdit, fingerprint, readEdit, readSelection, reverseEdit, storeIndex } from '../../../scripts/content-store.mjs';
import { withContentLock } from '../../../scripts/content-lock.mjs';
import { assertSameOrigin, requireAdminApi } from '../auth/guard';
import { siteStore, refreshContent } from '../content/backup';

export type Files = Map<string, Buffer>;
export type Transform = (files: Files, input: unknown) => Files | Promise<Files>;

const size = (files:Files) => [...files.entries()].reduce((n,[name,bytes]) => name.startsWith('.history/') ? n : n+bytes.length,0);
export const fail = (error: unknown,status=400) => Response.json({error:error instanceof Error ? error.message : '无法完成操作'}, {status});

export const textEntry = (key:string) => key.startsWith('posts/') || key.startsWith('working/') || !key.includes('/');

/** 预览和确认都核对文本、改稿、相关图片与目标的指纹。无关图片和历史不计入本批上限。 */
export async function transaction(request: Request, kind: 'media'|'taxonomy'|'undo', transform?: Transform) {
  const denied = requireAdminApi(request) || assertSameOrigin(request);
  if (denied) return denied;
  try {
    const payload = await request.json();
    if (!payload || !['preview','apply'].includes(payload.action)) return fail(new Error('请先预览更改'));
    const store = siteStore();
    return await withContentLock(store.root, async () => {
      const edit = kind === 'undo' ? await readEdit(store,payload.input?.id) : null;
      const include = kind === 'media' ? affectedImages(payload.input) : new Set<string>();
      const index = await storeIndex(store);
      const before: Files = await readSelection(store,index,(key:string) => textEntry(key) || include.has(key) || !!edit?.after.has(key));
      const current = fingerprint(before);
      if (payload.action === 'apply' && (payload.current !== current || payload.confirm !== true)) {
        return fail(new Error('站点内容已改变或尚未确认，请重新预览。'),409);
      }
      const next: Files = edit ? reverseEdit(before,edit) : await transform!(new Map(before), payload.input);
      checkEdit(index, before, next);
      if (edit) {
        const refs = mediaReferences(next);
        for (const key of edit.after.keys()) {
          if (key.startsWith('uploads/') && !next.has(key) && refs.get('/'+key)?.length) {
            throw new Error('该图片已被其他内容使用，不能撤销。');
          }
          if (key.startsWith('posts/')) {
            const work = 'working/' + key.slice(6,-3) + '.json';
            if (before.has(work) && !edit.after.has(work)) throw new Error('文章已有新改稿，请先核对再撤销。');
          }
        }
      } else if (kind === 'media') {
        for (const key of next.keys()) {
          if (key.startsWith('uploads/') && !before.has(key) && index.has('.history/media-trash/' + key.slice(8)) &&
            !include.has('.history/media-trash/' + key.slice(8))) throw new Error('回收站已有同名图片，请先核对。');
        }
      }
      const target = fingerprint(next);
      if (payload.action === 'preview') {
        const plan = changes(before,next);
        return Response.json({current,target,changes:plan,count:plan.length,beforeBytes:size(before),afterBytes:size(next)});
      }
      if (!payload.target || payload.target !== target) return fail(new Error('操作和此前预览不一致，请重新预览。'),409);
      const result = await commitEdit(store,before,next,kind);
      refreshContent();
      return Response.json(result);
    });
  } catch (error) { return fail(error); }
}
