// Price list ⇄ CSV for Excel (Russian Excel opens ";"-separated UTF-8 files with a BOM).
import type { WorkItem, WorkStageId } from '../types.ts';
import { WORK_STAGES } from './workCatalog.ts';

const HEADER = ['Код', 'Этап', 'Работа', 'Ед.', 'Работа, сом', 'Материал Стандарт', 'Материал Комфорт', 'Материал Премиум'];

const cell = (v: string | number) => {
  const s = String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function priceListToCsv(items: WorkItem[]): string {
  const rows = items.map((it) => [
    it.id,
    WORK_STAGES.find((s) => s.id === it.stage)?.name.ru || it.stage,
    it.name.ru,
    it.unit,
    it.workPrice,
    it.materialPrice.standard,
    it.materialPrice.comfort,
    it.materialPrice.premium,
  ]);
  return '\uFEFF' + [HEADER, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

// Minimal CSV parser: quotes, "" escapes, ; , or tab separators (whatever Excel saved).
function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const sep = [';', '\t', ','].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const money = (v: string | undefined) => {
  const n = Number(String(v ?? '').replace(/\s|\u00a0/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

export interface CsvImportResult {
  items: WorkItem[];
  updated: number;
  added: number;
  skipped: number;
}

// Applies prices (and Russian names) from the file onto the current list, matched by "Код".
// Rows with a new code and a known stage are added; everything else is left as it was.
export function applyPriceCsv(current: WorkItem[], text: string): CsvImportResult {
  const rows = parseCsv(text);
  const body = rows.length && /код|id/i.test(rows[0][0] || '') ? rows.slice(1) : rows;
  const items = current.map((it) => ({ ...it, materialPrice: { ...it.materialPrice }, name: { ...it.name } }));
  let updated = 0;
  let added = 0;
  let skipped = 0;
  for (const r of body) {
    const [id, stageName, name, , work, std, comf, prem] = r.map((c) => c.trim());
    const prices = [money(work), money(std), money(comf), money(prem)];
    if (!id || prices.some((p) => p === null)) {
      skipped++;
      continue;
    }
    const [w, s, c, p] = prices as number[];
    const existing = items.find((it) => it.id === id);
    if (existing) {
      const changed =
        existing.workPrice !== w ||
        existing.materialPrice.standard !== s ||
        existing.materialPrice.comfort !== c ||
        existing.materialPrice.premium !== p ||
        (name && existing.name.ru !== name);
      existing.workPrice = w;
      existing.materialPrice = { standard: s, comfort: c, premium: p };
      if (name) existing.name.ru = name.slice(0, 120);
      if (changed) updated++;
      continue;
    }
    const stage = WORK_STAGES.find((st) => st.name.ru.toLowerCase() === (stageName || '').toLowerCase() || st.id === stageName);
    if (!stage || !name || !/^[\w-]{1,40}$/.test(id)) {
      skipped++;
      continue;
    }
    items.push({
      id,
      stage: stage.id as WorkStageId,
      name: { ru: name.slice(0, 120), ky: name.slice(0, 120), en: name.slice(0, 120) },
      unit: 'm2',
      basis: 'floor',
      workPrice: w,
      materialPrice: { standard: s, comfort: c, premium: p },
      enabledByDefault: false,
    });
    added++;
  }
  return { items, updated, added, skipped };
}
