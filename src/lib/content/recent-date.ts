import type { PostData } from './schema';
import { lastChange, localTime, publicationTime } from './publication';

/** 首页按实际发布时间或修订时间排序，日期也使用同一时间的北京时间。 */
export function recentDate(data: PostData): { date: string; revised: boolean } {
  const published = Math.max(publicationTime(data), data.publishedAt?.getTime() ?? 0);
  const changed = Math.max(published, lastChange(data));
  const day = (time: number) => localTime(new Date(time)).slice(0, 10);
  return { date: day(changed), revised: day(changed) > day(published) };
}
