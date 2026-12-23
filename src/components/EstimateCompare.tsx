import { useEffect, useState } from 'react';
import { GitCompare, X } from 'lucide-react';
import type { Lang, WorkEstimate, WorkStageId } from '../types.ts';
import { WORK_STAGES } from '../data/workCatalog.ts';
import { formatKgs } from '../i18n.ts';

const KEY = 'rh_compare_v1';

interface Snapshot {
  savedAt: string;
  rooms: number;
  areaSqm: number;
  tier: string;
  stages: Array<{ id: WorkStageId; totalKgs: number }>;
  totalKgs: number;
  days: number;
}

const TEXT = {
  ru: {
    save: 'Запомнить этот вариант для сравнения',
    resave: 'Запомнить текущий вместо сохранённого',
    title: 'Сравнение вариантов',
    saved: 'Сохранённый',
    now: 'Текущий',
    diff: 'Разница',
    total: 'Итого',
    days: 'Срок, дней',
    hint: 'Поменяйте класс материалов, работы или отделку — разница посчитается здесь.',
    rooms: 'комн.',
  },
  ky: {
    save: 'Бул вариантты салыштыруу үчүн сактоо',
    resave: 'Учурдагыны сактоо',
    title: 'Варианттарды салыштыруу',
    saved: 'Сакталган',
    now: 'Учурдагы',
    diff: 'Айырма',
    total: 'Жалпы',
    days: 'Мөөнөт, күн',
    hint: 'Материалдын классын, иштерди же жасалгаларды өзгөртүңүз — айырма бул жерде эсептелет.',
    rooms: 'бөлмө',
  },
  en: {
    save: 'Remember this variant to compare',
    resave: 'Remember the current one instead',
    title: 'Variant comparison',
    saved: 'Saved',
    now: 'Current',
    diff: 'Difference',
    total: 'Total',
    days: 'Duration, days',
    hint: 'Change the materials class, works or finishes — the difference shows here.',
    rooms: 'rooms',
  },
} as const;

const TIER: Record<string, string> = { standard: 'Стандарт', comfort: 'Комфорт', premium: 'Премиум' };

function snapshotOf(e: WorkEstimate): Snapshot {
  return {
    savedAt: new Date().toISOString(),
    rooms: e.params.rooms,
    areaSqm: e.params.areaSqm,
    tier: e.params.tier,
    stages: e.stages.map((s) => ({ id: s.id, totalKgs: s.totalKgs })),
    totalKgs: e.totalKgs,
    days: e.days,
  };
}

// Side-by-side: a remembered estimate vs the one on screen, stage by stage.
export function EstimateCompare({ estimate, lang }: { estimate: WorkEstimate; lang: Lang }) {
  const t = TEXT[lang] || TEXT.ru;
  const [saved, setSaved] = useState<Snapshot | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setSaved(JSON.parse(raw) as Snapshot);
    } catch {
      // ignore broken storage
    }
  }, []);

  const remember = () => {
    const snap = snapshotOf(estimate);
    setSaved(snap);
    try {
      localStorage.setItem(KEY, JSON.stringify(snap));
    } catch {
      // private mode: keep in memory only
    }
  };
  const clear = () => {
    setSaved(null);
    try {
      localStorage.removeItem(KEY);
    } catch {
      // ignore
    }
  };

  if (!saved) {
    return (
      <button
        type="button"
        onClick={remember}
        className="mt-3 w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl border border-white/15 text-xs font-medium text-slate-200 hover:bg-white/5 cursor-pointer"
      >
        <GitCompare className="w-4 h-4" /> {t.save}
      </button>
    );
  }

  const ids = Array.from(new Set([...saved.stages.map((s) => s.id), ...estimate.stages.map((s) => s.id)]));
  const order = WORK_STAGES.map((w) => w.id);
  ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const val = (list: Array<{ id: WorkStageId; totalKgs: number }>, id: WorkStageId) => list.find((s) => s.id === id)?.totalKgs || 0;
  const sign = (n: number) => (n > 0 ? `+${formatKgs(n)}` : n < 0 ? `−${formatKgs(-n)}` : '—');
  const color = (n: number) => (n > 0 ? 'text-rose-300' : n < 0 ? 'text-emerald-300' : 'text-slate-500');
  const head = (s: { rooms: number; areaSqm: number; tier: string }) => `${s.rooms} ${t.rooms}, ${s.areaSqm} м², ${TIER[s.tier] || s.tier}`;
  const diffTotal = estimate.totalKgs - saved.totalKgs;

  return (
    <div className="mt-4 rounded-xl border border-white/10 p-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-slate-100">
        <GitCompare className="w-4 h-4 text-amber-400" /> {t.title}
        <button type="button" onClick={clear} aria-label="×" className="ml-auto p-1 text-slate-400 hover:text-white cursor-pointer">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="mt-2 w-full tabular-nums text-[11px]">
          <thead>
            <tr className="text-slate-400">
              <th className="text-left font-normal py-1"></th>
              <th className="text-right font-normal py-1 px-1">
                {t.saved}
                <div className="text-[10px]">{head(saved)}</div>
              </th>
              <th className="text-right font-normal py-1 px-1">
                {t.now}
                <div className="text-[10px]">{head(estimate.params)}</div>
              </th>
              <th className="text-right font-normal py-1 pl-1">{t.diff}</th>
            </tr>
          </thead>
          <tbody className="text-slate-200">
            {ids.map((id) => {
              const a = val(saved.stages, id);
              const b = val(estimate.stages, id);
              return (
                <tr key={id} className="border-t border-white/5">
                  <td className="py-1 pr-1">{WORK_STAGES.find((w) => w.id === id)?.name[lang] || id}</td>
                  <td className="py-1 px-1 text-right whitespace-nowrap">{a ? formatKgs(a) : '—'}</td>
                  <td className="py-1 px-1 text-right whitespace-nowrap">{b ? formatKgs(b) : '—'}</td>
                  <td className={`py-1 pl-1 text-right whitespace-nowrap ${color(b - a)}`}>{sign(b - a)}</td>
                </tr>
              );
            })}
            <tr className="border-t border-white/15 font-semibold">
              <td className="py-1.5">{t.total}</td>
              <td className="py-1.5 px-1 text-right whitespace-nowrap">{formatKgs(saved.totalKgs)}</td>
              <td className="py-1.5 px-1 text-right whitespace-nowrap text-amber-400">{formatKgs(estimate.totalKgs)}</td>
              <td className={`py-1.5 pl-1 text-right whitespace-nowrap ${color(diffTotal)}`}>{sign(diffTotal)}</td>
            </tr>
            <tr className="text-slate-400">
              <td className="py-1">{t.days}</td>
              <td className="py-1 px-1 text-right whitespace-nowrap">{saved.days}</td>
              <td className="py-1 px-1 text-right whitespace-nowrap">{estimate.days}</td>
              <td className="py-1 pl-1 text-right whitespace-nowrap">{estimate.days - saved.days || '—'}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-slate-400">{t.hint}</p>
      <button type="button" onClick={remember} className="mt-2 text-amber-400 hover:underline cursor-pointer">
        {t.resave}
      </button>
    </div>
  );
}
