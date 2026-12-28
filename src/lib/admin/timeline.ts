import { localTime } from '../content/publication';

/** 与预约时间使用同一时区。磁盘时间戳与接口仍保留 ISO 格式。 */
export function formatTime(value: string | number) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '时间未知';
  return localTime(date).replace('T',' ') + ':' + String(date.getUTCSeconds()).padStart(2, '0');
}

const reasons = new Map([
  ['manual','手动快照'], ['snapshot','本地快照'], ['save','保存前'],
  ['before-restore','还原前'], ['before-delete','移入回收站前'],
  ['before-draft','下架前'], ['before-publish','发布前'], ['before-scheduled','定时更新前'],
  ['previous-edit','上一份改稿'], ['discard-edit','已撤销的改稿'],
]);

export const snapshotReason = (reason: string) => reasons.get(reason) ?? reason;
