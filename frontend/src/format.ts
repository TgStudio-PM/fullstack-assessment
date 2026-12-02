import type { Status } from './api';

export const statusText: Record<Status, string> = {
  PENDING: '等待中',
  RUNNING: '运行中',
  SUCCESS: '成功',
  FAILED: '失败',
  SKIPPED: '已跳过',
};

export const integer = new Intl.NumberFormat('en-US');
export const money = new Intl.NumberFormat('zh-CN', {
  style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 2,
});

export function elapsed(ms: number | null | undefined) {
  return ms == null ? '—' : `${integer.format(ms)} ms`;
}
