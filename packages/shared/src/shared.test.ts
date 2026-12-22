// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { countWords, normalizeSearch, permissionsOf, roleCan, translate } from './index.ts';

describe('shared', () => {
  it('chuẩn hóa tìm kiếm và đếm chữ tiếng Việt', () => {
    expect(normalizeSearch('  Đường  Phố Hà Nội ')).toBe('duong pho ha noi');
    expect(countWords('Bãi xe số một')).toBe(4);
  });

  it('BR-K02 quyền theo vai trò (đặc tả mục 9)', () => {
    expect(roleCan('owner', 'settings.manage')).toBe(true);
    expect(roleCan('manager', 'time.adjust')).toBe(true);
    expect(roleCan('manager', 'fee.approve')).toBe(true);
    expect(roleCan('manager', 'settings.manage')).toBe(false);
    expect(roleCan('cashier', 'gate.exit')).toBe(true);
    expect(roleCan('cashier', 'fee.approve')).toBe(false);
    expect(roleCan('cashier', 'time.adjust')).toBe(false);
    expect(roleCan('cashier', 'invoice.adjust')).toBe(false);
    expect(roleCan('guard', 'gate.exit')).toBe(false);
    expect(permissionsOf('guard')).toEqual(['gate.entry', 'lot.view', 'pass.view']);
  });

  it('dịch câu có tham số', () => {
    expect(translate('vi', 'Xin chào {name}', { name: 'An' })).toBe('Xin chào An');
  });
});
