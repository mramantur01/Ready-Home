import { useEffect, useState } from 'react';
import { ChevronDown, Plus, Trash2, Wallet } from 'lucide-react';
import type { ExpenseKind, FinanceReport, FinanceRow, MasterItem as Master } from '../types.ts';
import { apiFetch } from '../apiClient.ts';
import { formatKgs, STATUS_LABELS } from '../i18n.ts';

const KIND: Record<ExpenseKind, string> = { materials: 'Материалы', brigade: 'Оплата бригаде', other: 'Прочее' };
const field = 'px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#16213a] border border-slate-200 dark:border-white/15 text-xs text-slate-900 dark:text-white';
const money = (n: number) => <span className={n < 0 ? 'text-rose-600 dark:text-rose-400' : ''}>{formatKgs(n)}</span>;

function AddExpense({ row, masters, onDone }: { row: FinanceRow; masters: Master[]; onDone: (r: FinanceReport) => void }) {
  const [kind, setKind] = useState<ExpenseKind>('materials');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(new Date().toLocaleDateString('sv-SE'));
  const [masterId, setMasterId] = useState(row.masterId);
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<FinanceReport & { error?: string }>('/api/admin/finance', {
      method: 'POST',
      auth: 'admin',
      body: JSON.stringify({ action: 'add', bookingId: row.bookingId, expense: { kind, amountKgs: Number(amount.replace(/\s/g, '')), note, date, masterId } }),
    });
    if (res.ok) {
      setAmount('');
      setNote('');
      setErr('');
      onDone(res.data);
    } else setErr(res.data.error || 'Ошибка.');
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <select value={kind} onChange={(e) => setKind(e.target.value as ExpenseKind)} className={field} aria-label="Вид расхода">
        {(Object.keys(KIND) as ExpenseKind[]).map((k) => (
          <option key={k} value={k}>
            {KIND[k]}
          </option>
        ))}
      </select>
      {kind === 'brigade' && (
        <select value={masterId} onChange={(e) => setMasterId(e.target.value)} className={field} aria-label="Кому">
          {masters.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      )}
      <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="Сумма, сом" className={`${field} w-28`} />
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} aria-label="Дата" />
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Что купили / за что" className={`${field} flex-1 min-w-40`} />
      <button type="submit" disabled={!amount} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold disabled:opacity-50 cursor-pointer">
        <Plus className="w-3.5 h-3.5" /> Добавить
      </button>
      {err && <span className="text-xs text-rose-600">{err}</span>}
    </form>
  );
}

// Admin: money per object — received, spent, profit; and what each brigade is owed.
export function FinancePanel({ masters }: { masters: Master[] }) {
  const [report, setReport] = useState<FinanceReport | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [pct, setPct] = useState('');

  useEffect(() => {
    void apiFetch<FinanceReport>('/api/admin/finance', { auth: 'admin' }).then((r) => {
      if (r.ok) {
        setReport(r.data);
        setPct(r.data.brigadePct ? String(r.data.brigadePct) : '');
      }
    });
  }, []);

  const call = async (body: Record<string, unknown>) => {
    const r = await apiFetch<FinanceReport>('/api/admin/finance', { method: 'POST', auth: 'admin', body: JSON.stringify(body) });
    if (r.ok) setReport(r.data);
  };

  if (!report) return <div className="text-sm text-slate-500">Загрузка…</div>;
  const t = report.rows.reduce(
    (a, r) => ({ contract: a.contract + r.contractKgs, received: a.received + r.receivedKgs, spent: a.spent + r.materialsKgs + r.brigadeKgs + r.otherKgs }),
    { contract: 0, received: 0, spent: 0 },
  );
  const tile = 'p-3 rounded-2xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-white/10';

  return (
    <div className="space-y-5 text-slate-900 dark:text-white">
      <div>
        <h4 className="text-sm font-semibold flex items-center gap-2">
          <Wallet className="w-4 h-4 text-amber-500" /> Финансы по объектам
        </h4>
        <p className="text-xs text-slate-500 mt-1">
          Видите только вы: клиенты и прорабы этого не видят. «Получено» берётся из оплат по этапам в «Ходе работ», расходы вносите здесь.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className={tile}>
          <div className="text-slate-500">По договорам</div>
          <div className="text-base font-bold tabular-nums">{formatKgs(t.contract)}</div>
        </div>
        <div className={tile}>
          <div className="text-slate-500">Получено от клиентов</div>
          <div className="text-base font-bold tabular-nums">{formatKgs(t.received)}</div>
        </div>
        <div className={tile}>
          <div className="text-slate-500">Потрачено</div>
          <div className="text-base font-bold tabular-nums">{formatKgs(t.spent)}</div>
        </div>
        <div className={tile}>
          <div className="text-slate-500">Прибыль сейчас (получено − потрачено)</div>
          <div className="text-base font-bold tabular-nums">{money(t.received - t.spent)}</div>
        </div>
      </div>

      <div className="space-y-2">
        {report.rows.length === 0 && <div className="text-xs text-slate-500">Пока нет объектов в работе. Объект появится здесь, когда заявка перейдёт в статус «В работе».</div>}
        {report.rows.map((r) => (
          <div key={r.bookingId} className="rounded-2xl border border-slate-200 dark:border-white/10">
            <button type="button" onClick={() => setOpen(open === r.bookingId ? null : r.bookingId)} className="w-full p-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-left text-xs cursor-pointer">
              <span className="font-semibold text-sm">
                <span className="text-amber-500 tabular-nums">{r.bookingId}</span> {r.clientName}
              </span>
              <span className="text-slate-500">
                {r.complexOrDistrict} · {STATUS_LABELS[r.status].ru} · {r.masterName}
              </span>
              <span className="ml-auto tabular-nums">
                договор {formatKgs(r.contractKgs)} · получено {formatKgs(r.receivedKgs)} · расходы {formatKgs(r.materialsKgs + r.brigadeKgs + r.otherKgs)} · прибыль{' '}
                <b>{money(r.profitKgs)}</b>
              </span>
              <ChevronDown className={`w-4 h-4 transition-transform ${open === r.bookingId ? 'rotate-180' : ''}`} />
            </button>
            {open === r.bookingId && (
              <div className="px-3 pb-3 space-y-3 border-t border-slate-200 dark:border-white/10 pt-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                  <div>Материалы: {formatKgs(r.materialsKgs)}</div>
                  <div>Бригаде: {formatKgs(r.brigadeKgs)}</div>
                  <div>Прочее: {formatKgs(r.otherKgs)}</div>
                  <div>Плановая прибыль: {money(r.plannedProfitKgs)}</div>
                </div>
                <AddExpense row={r} masters={masters} onDone={setReport} />
                {r.expenses.length > 0 && (
                  <table className="w-full text-xs tabular-nums">
                    <tbody>
                      {[...r.expenses].reverse().map((e) => (
                        <tr key={e.id} className="border-t border-slate-100 dark:border-white/5">
                          <td className="py-1 pr-2 whitespace-nowrap">{e.date}</td>
                          <td className="py-1 pr-2">{KIND[e.kind]}{e.kind === 'brigade' && e.masterId ? ` · ${masters.find((m) => m.id === e.masterId)?.name || ''}` : ''}</td>
                          <td className="py-1 pr-2 text-slate-500">{e.note}</td>
                          <td className="py-1 pr-2 text-right whitespace-nowrap">{formatKgs(e.amountKgs)}</td>
                          <td className="py-1 w-6">
                            <button type="button" aria-label="Удалить расход" onClick={() => void call({ action: 'remove', bookingId: r.bookingId, expenseId: e.id })} className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-3 space-y-3">
        <div className="text-sm font-semibold">Расчёт с бригадами</div>
        <label className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          Бригаде идёт
          <input value={pct} onChange={(e) => setPct(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" className={`${field} w-16`} />
          % от стоимости работ (без материалов) по этапам, которые принял клиент
          <button type="button" onClick={() => void call({ action: 'settings', brigadePct: Number(pct) || 0 })} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-white/20 font-semibold cursor-pointer">
            Сохранить
          </button>
        </label>
        {!report.brigadePct && <p className="text-xs text-amber-600">Укажите долю бригады — без неё «начислено» не считается.</p>}
        <table className="w-full text-xs tabular-nums">
          <thead className="text-slate-500">
            <tr>
              <th className="text-left font-normal py-1">Прораб</th>
              <th className="text-right font-normal py-1">Работы принято</th>
              <th className="text-right font-normal py-1">Начислено</th>
              <th className="text-right font-normal py-1">Выплачено</th>
              <th className="text-right font-normal py-1">К выплате</th>
            </tr>
          </thead>
          <tbody>
            {report.payouts.map((p) => (
              <tr key={p.masterId} className="border-t border-slate-100 dark:border-white/5">
                <td className="py-1">{p.name}</td>
                <td className="py-1 text-right">{formatKgs(p.acceptedLabourKgs)}</td>
                <td className="py-1 text-right">{formatKgs(p.earnedKgs)}</td>
                <td className="py-1 text-right">{formatKgs(p.paidKgs)}</td>
                <td className="py-1 text-right font-semibold">{money(p.dueKgs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-[11px] text-slate-500">Выплату записывайте в объекте как расход «Оплата бригаде» — она сразу вычтется из «К выплате». Для заявок без подробной сметы берётся вся сумма принятого этапа.</p>
      </div>
    </div>
  );
}
