// SPDX-License-Identifier: GPL-3.0-or-later
// Hàm dùng chung cho nghiệp vụ bãi gửi xe: sinh mã, múi giờ của bãi.
import type { AppContext } from '../core/context.ts';
import { getShop } from './shop.ts';

/** Số thứ tự tăng dần theo ngày cho một loại mã (phiếu thu, chứng từ). Nằm trong transaction gọi ngoài. */
export function nextDailySeq(ctx: AppContext, scope: string, day: string): number {
  const key = `seq:${scope}:${day}`;
  const cur = Number(ctx.getMeta(key) ?? '0') + 1;
  ctx.setMeta(key, String(cur));
  return cur;
}

/** Số thứ tự tăng mãi (không reset), vd mã vé tháng VT00012. */
export function nextSeq(ctx: AppContext, scope: string): number {
  const key = `seq:${scope}`;
  const cur = Number(ctx.getMeta(key) ?? '0') + 1;
  ctx.setMeta(key, String(cur));
  return cur;
}

/** Mã hiển thị: tiền tố + yyMMdd + 4 số, vd PT2612160007. */
export function genCode(prefix: string, day: string, seq: number): string {
  return `${prefix}${day.slice(2).replace(/-/g, '')}${String(seq).padStart(4, '0')}`;
}

/** Múi giờ của bãi (trống = múi giờ của máy chạy phần mềm). */
export const shopTz = (ctx: AppContext): string | undefined => getShop(ctx).timezone || undefined;
