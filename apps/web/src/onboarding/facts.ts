// SPDX-License-Identifier: GPL-3.0-or-later
// Dữ kiện cho checklist người mới, đọc từ API có sẵn của HOLO Parking (chỉ GET, không sửa server).
// Mỗi dữ kiện đọc riêng: lỗi/thiếu quyền => undefined (coi như chưa biết, việc đó chưa đánh dấu).
import { apiGet } from './adapter.ts';
import type { Facts, Viewer } from './types.ts';

async function safe<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

export async function loadFacts(v: Viewer): Promise<Facts> {
  const has = (p: string) => v.permissions.includes(p);
  const [shop, types, zones, entries, exits] = await Promise.all([
    safe(() => apiGet<{ phone?: string | null; address?: string | null }>('/shop')),
    safe(() => apiGet<unknown[]>('/vehicle-types')),
    safe(() => apiGet<{ capacities: { capacity: number }[] }[]>('/zones')),
    // Lượt xe bất kỳ (không lọc ngày), lượt đã ra
    has('lot.view') ? safe(() => apiGet<unknown[]>('/parking?limit=1')) : undefined,
    has('lot.view') ? safe(() => apiGet<unknown[]>('/parking?status=out&limit=1')) : undefined,
  ]);
  return {
    shopInfo: shop ? !!(shop.phone?.trim() || shop.address?.trim()) : undefined,
    hasTypes: Array.isArray(types) ? types.length > 0 : undefined,
    hasZones: Array.isArray(zones) ? zones.some((z) => z.capacities.some((c) => c.capacity > 0)) : undefined,
    hasEntry: Array.isArray(entries) ? entries.length > 0 : undefined,
    hasExit: Array.isArray(exits) ? exits.length > 0 : undefined,
  };
}
