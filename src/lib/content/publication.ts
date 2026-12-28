import type { PostData } from './schema';

// 后台日期和没有时区的整日发布日期按北京时间解释，文件中的 date 仍保留原日历日。
const OFFSET = 8 * 60 * 60 * 1000;
export const localTime = (date: Date) => new Date(date.getTime() + OFFSET).toISOString().slice(0, 16);
export const chinaToday = () => localTime(new Date()).slice(0, 10);
export function parseSchedule(text: string): Date | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text)) return null;
  const time = new Date(text + ':00+08:00');
  return Number.isFinite(time.getTime()) && localTime(time) === text ? time : null;
}
export function publicationTime(data: PostData) {
  const value = data.date.valueOf();
  const byDate = value % 86400000 === 0 ? value - OFFSET : value;
  return Math.max(byDate, data.publishAt?.valueOf() ?? byDate);
}
export function isScheduled(data: PostData, now = Date.now()) {
  return !data.draft && publicationTime(data) > now;
}
export function canRead(data: PostData, now = Date.now()) {
  return !data.draft && data.visibility !== 'private' && !isScheduled(data, now);
}
export function isListed(data: PostData, now = Date.now()) {
  return canRead(data, now) && data.visibility !== 'unlisted';
}
export function statusLabel(data: PostData) {
  if (data.draft) return '草稿';
  if (isScheduled(data)) return '定时 · ' + localTime(new Date(publicationTime(data))).replace('T', ' ');
  return data.visibility === 'private' ? '私密' : data.visibility === 'unlisted' ? '仅链接可见' : '已发布';
}
export function lastChange(data: PostData) {
  return Math.max(data.updatedAt?.getTime() ?? 0, data.publishAt?.getTime() ?? 0,
    data.publishedAt?.getTime() ?? data.date.getTime());
}
