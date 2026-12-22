// SPDX-License-Identifier: GPL-3.0-or-later
// Các file đi kèm bản phát hành không còn sót tên của khuôn dựng (HOLO Bida, HOLO Salon).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const files = ['THIRD_PARTY_LICENSES.txt', 'launcher/app.manifest', 'deploy/.env.example', 'docs/04-cai-dat-vps.md'].filter((f) => fs.existsSync(path.join(root, f)));

describe('file phát hành', () => {
  it.each(files)('%s không còn tên của khuôn (Bida, Salon)', (f) => {
    expect(read(f)).not.toMatch(/salon|bida|billiard/i);
  });
  it.each(['README.md', 'MIEN-TRU-TRACH-NHIEM.md', 'DIEU-KHOAN-BO-SUNG.md', 'SECURITY.md', 'docs/HUONG-DAN-NHANH.txt', 'package.json', 'launcher/ParkingHoloAI.cs', 'installer/ParkingHoloAI.nsi', 'docs/release-notes/v0.1.0.md'])(
    '%s không còn chữ ngành bida của khuôn',
    (f) => {
      expect(read(f)).not.toMatch(/bida|billiard|snooker|quán|sơ đồ bàn|tiền giờ|gọi đồ|thuê cơ|hội viên|phiên chơi/i);
    },
  );
  it('manifest của launcher mang tên ParkingHoloAI', () => {
    expect(read('launcher/app.manifest')).toContain('name="ParkingHoloAI.Launcher"');
  });
  it('file giấy phép bên thứ ba ghi tên HOLO Parking', () => {
    expect(read('THIRD_PARTY_LICENSES.txt').split(/\r?\n/)[0]).toMatch(/^HOLO Parking /);
  });
  it('miễn trừ trách nhiệm nói về phí gửi xe, ảnh xe / biển số là dữ liệu cá nhân, không tích hợp barie', () => {
    const own = read('MIEN-TRU-TRACH-NHIEM.md').split('## 5.')[1]!.split('\n## ')[0]!;
    expect(own).not.toMatch(/phiếu dịch vụ|thợ|tiền công|hoa hồng|sổ quỹ|tiền giờ/i);
    expect(own).toMatch(/phí gửi xe/i);
    expect(own).toMatch(/dữ liệu cá nhân/i);
    expect(own).toMatch(/barie/i);
  });
});
