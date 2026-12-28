/**
 * 后台上传的图片。
 *
 * 按需渲染之后，构建期拷贝的 public/ 里不会有"运行期间上传"的文件，
 * 所以图片不走 public/，而是放在仓库里的 uploads/ 目录（可以随 git 一起备份），
 * 由 src/pages/uploads/[file].ts 这个路由在请求时读出来。
 */
import { uploadsDir } from './content/paths';

export { uploadsDir };
export { UPLOAD_NAME_RE } from './images';

/** 允许的扩展名 → Content-Type */
export const UPLOAD_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
};
