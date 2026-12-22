// SPDX-License-Identifier: GPL-3.0-or-later
// Mọi câu t('...') trong giao diện phải có bản tiếng Anh.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EN } from '../packages/shared/src/i18n/en.ts';

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? files(p) : /\.tsx?$/.test(d.name) ? [p] : [];
  });
}

const unescape = (s: string) => s.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));

describe('i18n', () => {
  it('has an English translation for every t() string in the web app', () => {
    const missing = new Set<string>();
    for (const f of files(path.resolve(__dirname, '../apps/web/src'))) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) {
        const key = unescape(m[1]!);
        if (!(key in EN)) missing.add(key);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('bản dịch không còn chữ của khuôn dựng (quán bida HOLO Bida, quán tóc HOLO Salon, quán ăn HOLO Eat)', () => {
    const other =
      /bida|billiard|snooker|sơ đồ bàn|mở bàn|bàn chơi|loại bàn|phiên chơi|giờ chơi|tiền giờ|gọi món|gọi đồ|thực đơn|quầy pha chế|ra đồ|hội viên|thuê dụng cụ|quán|thợ|xoay tua|tóc|phiếu dịch vụ|hoa hồng|tiền công|barber|salon|haircut|rotation|commission|restaurant|kitchen|table map|pool table|\bcue\b|member discount|\bvenue\b/i;
    expect(Object.entries(EN).filter(([vi, en]) => other.test(vi) || other.test(en))).toEqual([]);
  });

  it('mọi câu trong bản dịch đều còn được dùng trong mã nguồn (không sót câu của khuôn cũ)', () => {
    const src = ['../apps/web/src', '../apps/server/src', '../packages/shared/src']
      .flatMap((d) => files(path.resolve(__dirname, d)))
      .filter((f) => !/en\.ts$|\.test\.ts$/.test(f))
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n');
    // Mẫu có {x} dùng để dịch thông báo đã ghép tham số từ máy chủ: đổi {x} thành ${...} để tìm trong chuỗi `...`
    const used = (vi: string) => {
      const q = vi.replace(/'/g, "\\'");
      if (src.includes(`'${q}'`) || src.includes(`"${vi}"`)) return true;
      if (!vi.includes('{')) return false;
      const parts = vi.split(/\{\w+\}/).filter((p) => p.length >= 3);
      return parts.length > 0 && parts.every((p) => src.includes(p));
    };
    expect(Object.keys(EN).filter((vi) => !used(vi))).toEqual([]);
  });
});
