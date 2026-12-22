// SPDX-License-Identifier: GPL-3.0-or-later
// Đồng hồ theo giờ MÁY CHỦ (BR-K05): mỗi phản hồi có serverNow → lưu độ lệch so với giờ máy này,
// đồng hồ trên màn hình = Date.now() + độ lệch. Máy trạm lệch giờ hay mất mạng vẫn đếm đúng vì mốc
// bắt đầu nằm ở máy chủ; nối lại thì tải lại và khớp.
import { useEffect, useState } from 'react';
import { clockOffset } from '@parking/shared';

let offset = 0;

export function syncServerClock(serverNow: number | undefined): void {
  if (typeof serverNow === 'number' && serverNow > 0) offset = clockOffset(serverNow, Date.now());
}

export const serverNow = () => Date.now() + offset;

/** Vẽ lại mỗi `ms` (mặc định 1 giây) để đồng hồ chạy. */
export function useTick(ms = 1000): number {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return serverNow();
}
