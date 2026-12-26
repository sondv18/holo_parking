// SPDX-License-Identifier: GPL-3.0-or-later
// Kiểm tra bản mới trên trang phát hành GitHub của kho mã (chỉ đọc, không tự tải / tự cài).
import type { AppContext } from '../core/context.ts';
import { pickSetup } from './selfUpdate.ts';

/** Kho mã để kiểm tra bản mới, dạng "owner/repo". Đặt PK_UPDATE_REPO rỗng để tắt. */
export const UPDATE_REPO = process.env.PK_UPDATE_REPO ?? 'sondv18/holo_parking';

export interface UpdateInfo {
  enabled: boolean;
  current: string;
  latest?: string;
  url?: string;
  notes?: string;
  newer?: boolean;
  canInstall?: boolean;
  error?: string;
}

let cache: { at: number; data: UpdateInfo } | null = null;

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number(x) || 0);
  const pb = b.split(/[.-]/).map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export async function checkForUpdate(ctx: AppContext, force = false): Promise<UpdateInfo> {
  const current = ctx.opts.version;
  if (!UPDATE_REPO) return { enabled: false, current };
  if (!force && cache && Date.now() - cache.at < 6 * 3600_000) return cache.data;
  try {
    const res = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'holo-parking-update-check' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { tag_name: string; html_url: string; body?: string; assets?: unknown };
    const latest = j.tag_name.replace(/^v/, '');
    const data: UpdateInfo = { enabled: true, current, latest, url: j.html_url, notes: (j.body ?? '').slice(0, 2000), newer: compareVersions(latest, current) > 0, canInstall: !!ctx.opts.selfUpdate && !!pickSetup(j) };
    cache = { at: Date.now(), data };
    return data;
  } catch (e) {
    return { enabled: true, current, error: `Không kiểm tra được bản mới (${(e as Error).message})` };
  }
}
