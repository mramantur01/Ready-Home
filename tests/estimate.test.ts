// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampParams,
  computeQuantities,
  computeWorkEstimate,
  defaultSelections,
  DEFAULT_APARTMENT,
  DEFAULT_PRICE_LIST,
} from '../src/data/workCatalog.ts';
import { FINISH_GROUPS, sanitizeFinishes } from '../src/data/finishCatalog.ts';
import { decodeEstimate, encodeEstimate } from '../src/data/estimateShare.ts';
import { computeShoppingList } from '../src/data/materialsCatalog.ts';
import { referralCode } from '../src/data/referral.ts';
import { buildSlots, isSlotFree, DEFAULT_SCHEDULE } from '../src/data/schedule.ts';

const est = () => computeWorkEstimate(DEFAULT_PRICE_LIST, DEFAULT_APARTMENT, defaultSelections(DEFAULT_PRICE_LIST, DEFAULT_APARTMENT));

test('default 2-room estimate is in a sane range and adds up', () => {
  const e = est();
  assert.ok(e.totalKgs > 500_000 && e.totalKgs < 2_000_000, `total ${e.totalKgs}`);
  assert.equal(e.totalKgs, e.workKgs + e.materialsKgs);
  const stagesSum = e.stages.reduce((s, x) => s + x.totalKgs, 0);
  assert.equal(stagesSum, e.totalKgs);
  assert.ok(e.days > 20 && e.days < 120, `days ${e.days}`);
});

test('secondary housing adds demolition and costs more', () => {
  const p = { ...DEFAULT_APARTMENT, propertyType: 'secondary' as const };
  const sec = computeWorkEstimate(DEFAULT_PRICE_LIST, p, defaultSelections(DEFAULT_PRICE_LIST, p));
  assert.ok(sec.lines.some((l) => l.id === 'w-demo-walls'));
  assert.ok(sec.totalKgs > est().totalKgs);
});

test('unknown jobs and negative quantities are ignored', () => {
  const e = computeWorkEstimate(DEFAULT_PRICE_LIST, DEFAULT_APARTMENT, [
    { id: 'hack', qty: 999 },
    { id: 'w-wall-paint', qty: -5 },
    { id: 'w-wall-paint', qty: 10 },
  ]);
  assert.equal(e.lines.length, 0);
});

test('finish surcharge raises material cost', () => {
  const groups = FINISH_GROUPS.map((g) =>
    g.id === 'bath_tile' ? { ...g, options: g.options.map((o, i) => (i === 1 ? { ...o, surcharge: 800 } : o)) } : g,
  );
  const sel = [{ id: 'w-tile-bath-walls', qty: 20 }];
  const plain = computeWorkEstimate(DEFAULT_PRICE_LIST, DEFAULT_APARTMENT, sel, { bath_tile: groups[2].options[0].id }, groups);
  const marble = computeWorkEstimate(DEFAULT_PRICE_LIST, DEFAULT_APARTMENT, sel, { bath_tile: groups[2].options[1].id }, groups);
  assert.equal(marble.materialsKgs - plain.materialsKgs, 20 * 800);
});

test('quantities grow with area and params are clamped', () => {
  const small = computeQuantities({ ...DEFAULT_APARTMENT, areaSqm: 40 });
  const big = computeQuantities({ ...DEFAULT_APARTMENT, areaSqm: 120 });
  assert.ok(big.walls > small.walls && big.floor > small.floor);
  const c = clampParams({ rooms: 99, areaSqm: -3, ceilingHeight: 10, bathrooms: 0 });
  assert.equal(c.rooms, 5);
  assert.equal(c.areaSqm, 18);
  assert.equal(c.ceilingHeight, 4);
  assert.equal(c.bathrooms, 1);
});

test('share link round-trips the estimate', () => {
  const state = {
    params: { ...DEFAULT_APARTMENT, rooms: 3, areaSqm: 90.5, tier: 'premium' as const, layout: '106 серия, 3-комн, 72 м²' },
    enabled: { 'w-wall-wallpaper': true, 'w-wall-paint': false },
    qty: { 'w-floor-laminate': 70 },
    finishes: { wall_paint: 'sage' },
  };
  const back = decodeEstimate(encodeEstimate(state));
  assert.deepEqual(back?.params, clampParams(state.params));
  assert.deepEqual(back?.enabled, state.enabled);
  assert.deepEqual(back?.qty, state.qty);
  assert.equal(back?.finishes.wall_paint, 'sage');
  assert.equal(decodeEstimate('<script>'), null);
});

test('only known finishes survive sanitizing', () => {
  assert.deepEqual(sanitizeFinishes({ wall_paint: 'sage', laminate: 'hacked', evil: 'x' }), { wall_paint: 'sage' });
});

test('shopping list rounds up to whole packs', () => {
  const list = computeShoppingList(est());
  const plaster = list.find((i) => i.name.startsWith('Штукатурка гипсовая'))!;
  assert.ok(plaster.packs * 30 >= plaster.amount);
  assert.ok(list.every((i) => Number.isInteger(i.packs) && i.packs >= 1));
});

test('referral code is stable and well-formed', () => {
  const a = referralCode('+996 555 200 001');
  assert.equal(a, referralCode('996555200001'));
  assert.match(a, /^REF[0-9A-Z]{6}$/);
  assert.notEqual(a, referralCode('+996 555 200 002'));
});

test('calendar hides taken, closed and too-soon slots', () => {
  // Monday 2026-12-21 07:00 Bishkek (UTC+6)
  const now = Date.parse('2026-12-21T01:00:00Z');
  const days = buildSlots(DEFAULT_SCHEDULE, [{ date: '2026-12-22', time: '11:00', status: 'pending' }], 7, now);
  const tue = days.find((d) => d.date === '2026-12-22')!;
  assert.equal(tue.slots.find((s) => s.time === '11:00')!.free, 0);
  assert.equal(tue.slots.find((s) => s.time === '13:00')!.free, 1);
  const sun = days.find((d) => d.date === '2026-12-27')!;
  assert.equal(sun.closed, true);
  // 09:30 Monday is within the 3-hour minimum notice from 07:00; 11:00 is not
  assert.equal(isSlotFree(DEFAULT_SCHEDULE, [], '2026-12-21', '09:30', now), false);
  assert.equal(isSlotFree(DEFAULT_SCHEDULE, [], '2026-12-21', '11:00', now), true);
  // cancelled bookings free the slot again
  assert.equal(isSlotFree(DEFAULT_SCHEDULE, [{ date: '2026-12-22', time: '11:00', status: 'cancelled' }], '2026-12-22', '11:00', now), true);
});

test('price list survives an Excel CSV round trip and applies edits by code', async () => {
  const { priceListToCsv, applyPriceCsv } = await import('../src/data/priceCsv.ts');
  const { DEFAULT_PRICE_LIST } = await import('../src/data/workCatalog.ts');
  const csv = priceListToCsv(DEFAULT_PRICE_LIST);
  assert.ok(csv.startsWith('\uFEFF'));
  const same = applyPriceCsv(DEFAULT_PRICE_LIST, csv);
  assert.equal(same.updated, 0);
  assert.equal(same.skipped, 0);
  assert.equal(same.items.length, DEFAULT_PRICE_LIST.length);
  // edit one price the way Excel saves it (spaces in numbers), add one new row, one broken row
  const first = DEFAULT_PRICE_LIST[0];
  const lines = csv.trim().split('\r\n');
  lines[1] = lines[1].split(';').map((c, i) => (i === 4 ? '1 234' : c)).join(';');
  lines.push(`w-new;${lines[1].split(';')[1]};"Монтаж ""полки""";шт;500;0;0;0`);
  lines.push('w-bad;;;;abc;;;');
  const res = applyPriceCsv(DEFAULT_PRICE_LIST, lines.join('\r\n'));
  assert.equal(res.updated, 1);
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 1);
  assert.equal(res.items.find((i) => i.id === first.id)?.workPrice, 1234);
  assert.equal(res.items.find((i) => i.id === 'w-new')?.name.ru, 'Монтаж "полки"');
  assert.equal(DEFAULT_PRICE_LIST[0].workPrice, first.workPrice); // original untouched
});

test('stage acceptance act includes the stage and escapes client text', async () => {
  const { buildStageActHtml } = await import('../src/data/contractPrint.ts');
  const { DEFAULT_SITE_CONTENT } = await import('../src/data/defaultContent.ts');
  const booking = {
    id: 'RH-123456',
    clientName: '<b>Айгуль</b>',
    phone: '+996 555 000 111',
    complexOrDistrict: 'Джал',
    addressDetails: 'кв. 5',
    areaSqm: 56,
    project: {
      startedAt: '2026-12-01T00:00:00Z',
      stages: [{ id: 'st-1', name: 'Плитка', amountKgs: 120000, paidKgs: 60000, status: 'accepted', acceptedAt: '2026-12-20T09:00:00Z', photos: [] }],
    },
  } as unknown as import('../src/types.ts').BookingRecord;
  const html = buildStageActHtml(booking, 'st-1', DEFAULT_SITE_CONTENT);
  assert.match(html, /АКТ ПРИЁМКИ/);
  assert.match(html, /«Плитка»/);
  assert.match(html, /120\s000 сом/);
  assert.ok(!html.includes('<b>Айгуль</b>'));
  assert.equal(buildStageActHtml(booking, 'missing', DEFAULT_SITE_CONTENT), '');
});
