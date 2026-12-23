import { useMemo, useState } from 'react';
import { Truck } from 'lucide-react';
import type { BookingRecord } from '../types.ts';
import { computeShoppingList, shoppingListText } from '../data/materialsCatalog.ts';
import { WORK_STAGES } from '../data/workCatalog.ts';

const KEY = 'rh_supplier_phone';

// Admin: send the material list of one object (or one stage) to a supplier on WhatsApp.
export function SupplierOrder({ booking }: { booking: BookingRecord }) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState(() => {
    try {
      return localStorage.getItem(KEY) || '';
    } catch {
      return '';
    }
  });
  const [stage, setStage] = useState('all');
  const est = booking.workEstimate;
  const stages = useMemo(() => (est ? WORK_STAGES.filter((w) => est.lines.some((l) => l.stage === w.id)) : []), [est]);
  if (!est) return null;

  const items = computeShoppingList({ lines: stage === 'all' ? est.lines : est.lines.filter((l) => l.stage === stage) });
  const text = [
    `Здравствуйте! Заказ материалов для объекта ${booking.id} (${booking.complexOrDistrict}${booking.areaSqm ? `, ${booking.areaSqm} м²` : ''}):`,
    stage !== 'all' ? `Этап: ${WORK_STAGES.find((w) => w.id === stage)?.name.ru}` : '',
    shoppingListText(items),
    'Подскажите, пожалуйста, наличие, цену и сроки доставки.',
  ]
    .filter(Boolean)
    .join('\n');
  const digits = phone.replace(/\D/g, '');

  const send = () => {
    try {
      localStorage.setItem(KEY, phone);
    } catch {
      // ignore
    }
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/50 text-sky-600 dark:text-sky-400 text-xs font-semibold cursor-pointer"
      >
        <Truck className="w-3.5 h-3.5" /> Поставщику
      </button>
      {open && (
        <div className="basis-full mt-2 rounded-xl border border-slate-200 dark:border-white/10 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="WhatsApp поставщика, +996…"
              inputMode="tel"
              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#16213a] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-white w-52"
            />
            <select
              value={stage}
              onChange={(e) => setStage(e.target.value)}
              aria-label="Этап"
              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#16213a] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-white"
            >
              <option value="all">Все материалы</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name.ru}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={send}
              disabled={digits.length < 9 || !items.length}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-50 cursor-pointer"
            >
              Открыть WhatsApp
            </button>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-slate-600 dark:text-slate-300 max-h-48 overflow-y-auto">{items.length ? text : 'Для этого этапа материалов нет.'}</pre>
          <p className="text-slate-500">Сообщение откроется в WhatsApp — проверьте и отправьте сами. Номер поставщика запоминается на этом устройстве.</p>
        </div>
      )}
    </>
  );
}
