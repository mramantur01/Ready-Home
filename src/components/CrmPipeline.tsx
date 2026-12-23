import { BellRing } from 'lucide-react';
import type { BookingRecord, BookingStatus } from '../types.ts';
import { formatKgs, STATUS_LABELS } from '../i18n.ts';

const ORDER: BookingStatus[] = ['pending', 'in_progress', 'handover', 'completed', 'cancelled'];

function localTime(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

// "Перезвонить сегодня": reminders due today or overdue.
export function DueCalls({ bookings, onOpen }: { bookings: BookingRecord[]; onOpen: (id: string) => void }) {
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);
  const due = bookings
    .filter((b) => b.remindAt && Date.parse(b.remindAt) <= endOfDay.getTime() && b.status !== 'cancelled')
    .sort((a, b) => (a.remindAt || '').localeCompare(b.remindAt || ''));
  if (!due.length) return null;
  const now = Date.now();
  return (
    <div className="rounded-2xl border border-sky-500/40 bg-sky-500/10 p-4 space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold text-sky-800 dark:text-sky-200">
        <BellRing className="w-4 h-4" /> Перезвонить сегодня ({due.length})
      </div>
      <div className="flex flex-wrap gap-2">
        {due.map((b) => {
          const late = Date.parse(b.remindAt!) < now;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => onOpen(b.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                late ? 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'border-sky-500/40 bg-white/70 dark:bg-white/10 text-slate-800 dark:text-slate-100'
              }`}
            >
              {localTime(b.remindAt!)} · {b.clientName} · {b.phone}
              {late ? ' · просрочено' : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Kanban-style funnel: bookings by status with counts, sums and conversion.
export function CrmPipeline({
  bookings,
  onStatus,
  onOpen,
}: {
  bookings: BookingRecord[];
  onStatus: (id: string, status: BookingStatus) => void;
  onOpen: (id: string) => void;
}) {
  const total = bookings.length || 1;
  const won = bookings.filter((b) => b.status === 'in_progress' || b.status === 'handover' || b.status === 'completed').length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300">
        <span>
          Дошли до работ: <b className="text-slate-900 dark:text-white">{Math.round((won / total) * 100)}%</b> ({won} из {bookings.length})
        </span>
        <span>
          Сдано: <b className="text-slate-900 dark:text-white">{bookings.filter((b) => b.status === 'completed').length}</b>
        </span>
        <span>
          В работе на сумму:{' '}
          <b className="text-slate-900 dark:text-white">
            {formatKgs(bookings.filter((b) => b.status === 'in_progress' || b.status === 'handover').reduce((s, b) => s + b.totalPriceKgs, 0))}
          </b>
        </span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {ORDER.map((st) => {
          const list = bookings.filter((b) => b.status === st);
          const sum = list.reduce((s, b) => s + b.totalPriceKgs, 0);
          return (
            <div key={st} className="shrink-0 w-64 rounded-2xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-white/10 p-2.5 space-y-2">
              <div className="px-1">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  {STATUS_LABELS[st].ru} · {list.length}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">{formatKgs(sum)}</div>
              </div>
              <div className="space-y-2 max-h-[55vh] overflow-y-auto">
                {list.map((b) => (
                  <div key={b.id} className="rounded-xl bg-white dark:bg-[#192540] border border-slate-200 dark:border-white/10 p-2.5 text-xs space-y-1.5">
                    <button type="button" onClick={() => onOpen(b.id)} className="text-left w-full cursor-pointer">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        <span className="text-amber-500 tabular-nums mr-1">{b.id}</span> {b.clientName}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {b.complexOrDistrict}
                        {b.areaSqm ? ` · ${b.areaSqm} м²` : ''}
                      </div>
                      <div className="font-bold tabular-nums text-slate-900 dark:text-white">{formatKgs(b.totalPriceKgs)}</div>
                      {b.remindAt && <div className="text-sky-600 dark:text-sky-400">Перезвонить: {localTime(b.remindAt)}</div>}
                    </button>
                    <select
                      value={b.status}
                      onChange={(e) => onStatus(b.id, e.target.value as BookingStatus)}
                      aria-label="Статус"
                      className="w-full px-2 py-1 rounded-lg bg-white dark:bg-[#16213a] border border-slate-200 dark:border-white/15 text-[11px]"
                    >
                      {ORDER.map((o) => (
                        <option key={o} value={o}>
                          {STATUS_LABELS[o].ru}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
