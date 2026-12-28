/**
 * 底层文件操作工具：文件名校验、原子写、跨设备安全移动。
 */
import { access, mkdir, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/** 文件名（也就是文章 id、URL 里的那一段）允许的字符 */
const NAME_RE = /^[a-z0-9][a-z0-9-_]*$/;

export function checkFileName(name: string): string | null {
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) {
    return '这是 Windows 的保留文件名，请换一个名称以便跨平台备份和同步';
  }
  if (!NAME_RE.test(name)) {
    return '文件名只能用小写字母、数字、连字符和下划线，并且要以字母或数字开头';
  }
  return null;
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/** 原子写：临时文件 → fsync → rename */
export async function atomicWrite(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  // 临时文件放在同一个目录（同一个分区），rename 才是原子的；
  // 名字以 . 开头、以 .tmp 结尾，文章加载器不会把它当成文章
  const tmp = path.join(dir, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  const handle = await open(tmp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, filePath);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

/** 移动文件；跨磁盘分区（EXDEV）时自动回退为原子复制 + 删除原文件 */
export async function moveFile(srcPath: string, destPath: string): Promise<void> {
  await mkdir(path.dirname(destPath), { recursive: true });
  try {
    await rename(srcPath, destPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    const { readFile } = await import('node:fs/promises');
    const content = await readFile(srcPath, 'utf8');
    await atomicWrite(destPath, content);
    await unlink(srcPath);
  }
}
