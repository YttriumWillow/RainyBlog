/** 客户端和服务端共用的图片地址规则。预览图在上传时生成，原图地址永久不变。 */
export const UPLOAD_NAME_RE = /^\d+-[0-9a-f]{6}\.(jpg|jpeg|png|gif|webp|avif)$/;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,image/avif';

export function isUpload(src: string) {
  return src.startsWith('/uploads/') && UPLOAD_NAME_RE.test(src.slice('/uploads/'.length));
}

export function previewSrc(src: string) {
  return isUpload(src) ? src + '/?preview=1' : src;
}

/** 只在浏览器加载站内路径或 HTTPS 图片。站点不代理任意外部请求。 */
export function isImageSource(src: string) {
  if (!src || src.length > 2048 || /[\u0000-\u001f\u007f\\]/.test(src)) return false;
  if (/^\/(?!\/)/.test(src)) return src.length > 1;
  if (!/^https:\/\/[^/]/i.test(src)) return false;
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}
