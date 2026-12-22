// SPDX-License-Identifier: GPL-3.0-or-later
// Khai báo bãi: khu, loại xe (biểu giá, phí mất vé, giá vé tháng), sức chứa theo khu × loại xe; số xe
// đang gửi so với sức chứa (docs/02-dac-ta.md mục 2, BR-L..).
import type { z } from 'zod';
import { validateRate, type OccupancyDto, type ParkingRate, type VehicleTypeDto, type VehicleTypeInput, type ZoneDto, type ZoneInput } from '@parking/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';

export function typeDto(r: Row): VehicleTypeDto {
  return {
    id: r.id,
    name: r.name,
    code: r.code,
    requirePlate: !!r.require_plate,
    lostTicketFee: r.lost_ticket_fee,
    monthlyPrice: r.monthly_price,
    rate: JSON.parse(r.rate_json) as ParkingRate,
    sort: r.sort,
    active: !!r.active,
  };
}

export function listTypes(ctx: AppContext): VehicleTypeDto[] {
  return ctx.db.all<Row>('SELECT * FROM vehicle_types ORDER BY sort, name').map(typeDto);
}

export function getType(ctx: AppContext, id: string): Row {
  const r = ctx.db.get<Row>('SELECT * FROM vehicle_types WHERE id = ?', id);
  if (!r) throw notFound('Loại xe');
  return r;
}

/** Thêm / sửa loại xe. Biểu giá mới chỉ áp cho xe vào SAU khi lưu: lượt đang gửi giữ biểu giá đã chụp lúc vào (BR-L04). */
export function saveType(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof VehicleTypeInput>): VehicleTypeDto {
  requirePerm(actor, 'lot.manage');
  const err = validateRate(i.rate);
  if (err) throw badRequest(err);
  const now = ctx.now();
  const rid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      const old = getType(ctx, id);
      ctx.db.run(
        'UPDATE vehicle_types SET name = ?, code = ?, require_plate = ?, lost_ticket_fee = ?, monthly_price = ?, rate_json = ?, sort = ?, active = ?, updated_at = ? WHERE id = ?',
        i.name,
        i.code.toUpperCase(),
        i.requirePlate,
        i.lostTicketFee,
        i.monthlyPrice,
        JSON.stringify(i.rate),
        i.sort,
        i.active,
        now,
        id,
      );
      ctx.audit(actor, 'type.update', 'vehicle_type', id, { old: typeDto(old), new: i });
    } else {
      ctx.db.run(
        'INSERT INTO vehicle_types(id, name, code, require_plate, lost_ticket_fee, monthly_price, rate_json, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        rid,
        i.name,
        i.code.toUpperCase(),
        i.requirePlate,
        i.lostTicketFee,
        i.monthlyPrice,
        JSON.stringify(i.rate),
        i.sort,
        i.active,
        now,
        now,
      );
      ctx.audit(actor, 'type.create', 'vehicle_type', rid, i);
    }
  });
  ctx.notify('setup');
  return typeDto(getType(ctx, rid));
}

function zoneDto(ctx: AppContext, r: Row): ZoneDto {
  const caps = ctx.db.all<Row>('SELECT type_id, capacity FROM zone_capacity WHERE zone_id = ?', r.id);
  return { id: r.id, name: r.name, sort: r.sort, active: !!r.active, capacities: caps.map((c) => ({ typeId: c.type_id, capacity: c.capacity })) };
}

export function listZones(ctx: AppContext): ZoneDto[] {
  return ctx.db.all<Row>('SELECT * FROM zones ORDER BY sort, name').map((r) => zoneDto(ctx, r));
}

export function getZone(ctx: AppContext, id: string): Row {
  const r = ctx.db.get<Row>('SELECT * FROM zones WHERE id = ?', id);
  if (!r) throw notFound('Khu');
  return r;
}

export function saveZone(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof ZoneInput>): ZoneDto {
  requirePerm(actor, 'lot.manage');
  const now = ctx.now();
  const rid = id ?? uuidv7();
  ctx.db.tx(() => {
    for (const c of i.capacities) getType(ctx, c.typeId);
    if (id) {
      getZone(ctx, id);
      ctx.db.run('UPDATE zones SET name = ?, sort = ?, active = ?, updated_at = ? WHERE id = ?', i.name, i.sort, i.active, now, id);
    } else {
      ctx.db.run('INSERT INTO zones(id, name, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?)', rid, i.name, i.sort, i.active, now, now);
    }
    ctx.db.run('DELETE FROM zone_capacity WHERE zone_id = ?', rid);
    for (const c of i.capacities) ctx.db.run('INSERT INTO zone_capacity(zone_id, type_id, capacity) VALUES (?,?,?) ON CONFLICT DO UPDATE SET capacity = excluded.capacity', rid, c.typeId, c.capacity);
    ctx.audit(actor, id ? 'zone.update' : 'zone.create', 'zone', rid, i);
  });
  ctx.notify('setup', 'lot');
  return zoneDto(ctx, getZone(ctx, rid));
}

/** Số xe đang gửi theo khu × loại xe so với sức chứa (BR-L02). */
export function occupancy(ctx: AppContext): OccupancyDto[] {
  const zones = ctx.db.all<Row>('SELECT * FROM zones WHERE active = 1 ORDER BY sort, name');
  const types = ctx.db.all<Row>('SELECT * FROM vehicle_types ORDER BY sort, name');
  const caps = new Map(ctx.db.all<Row>('SELECT * FROM zone_capacity').map((c) => [`${c.zone_id}|${c.type_id}`, c.capacity as number]));
  const counts = new Map(ctx.db.all<Row>("SELECT zone_id, type_id, COUNT(*) AS n FROM parking_sessions WHERE status = 'in' GROUP BY zone_id, type_id").map((c) => [`${c.zone_id}|${c.type_id}`, c.n as number]));
  const out: OccupancyDto[] = [];
  for (const z of zones)
    for (const t of types) {
      const key = `${z.id}|${t.id}`;
      const capacity = caps.get(key) ?? 0;
      const inLot = counts.get(key) ?? 0;
      if (capacity > 0 || inLot > 0) out.push({ zoneId: z.id, zoneName: z.name, typeId: t.id, typeName: t.name, capacity, inLot });
    }
  return out;
}
