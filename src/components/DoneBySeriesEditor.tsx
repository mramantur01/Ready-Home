import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../apiClient.ts';

interface Data {
  counts: Record<string, number>;
  manual: Record<string, number>;
  series: string[];
}

// Admin: how many apartments are finished per series / complex. Sales on the site count
// automatically; objects finished before the site can be added here.
export function DoneBySeriesEditor() {
  const [data, setData] = useState<Data | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');

  const apply = (d: Data) => {
    setData(d);
    setManual(Object.fromEntries(Object.entries(d.manual).map(([k, v]) => [k, String(v)])));
  };

  useEffect(() => {
    void apiFetch<Data>('/api/admin/done-by-series', { method: 'POST', auth: 'admin', body: '{}' }).then((r) => r.ok && apply(r.data));
  }, []);

  const save = async () => {
    const r = await apiFetch<Data>('/api/admin/done-by-series', {
      method: 'POST',
      auth: 'admin',
      body: JSON.stringify({ manual: Object.fromEntries(Object.entries(manual).map(([k, v]) => [k, Number(v) || 0])) }),
    });
    if (r.ok) {
      apply(r.data);
      setMsg('Сохранено — на сайте у планировок появится «✓ сделали N кв.».');
    }
  };

  if (!data) return null;
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4 space-y-3 bg-slate-50 dark:bg-[#0f172a] mt-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <CheckCircle2 className="w-4 h-4 text-emerald-500" /> Сделанные квартиры по сериям и ЖК
      </div>
      <p className="text-xs text-slate-500">
        Объекты, сданные через сайт (статус «Сдан» и выбрана планировка), считаются сами. Здесь можно добавить квартиры, сданные раньше. Клиенты видят только
        число у планировки — без адресов и имён. Указывайте только реальные объекты.
      </p>
      <div className="grid sm:grid-cols-2 gap-2">
        {data.series.map((s) => (
          <label key={s} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
            <span className="flex-1 min-w-0 truncate">{s}</span>
            <span className="text-slate-400 tabular-nums">всего {data.counts[s] || 0}</span>
            <input
              value={manual[s] || ''}
              onChange={(e) => setManual({ ...manual, [s]: e.target.value.replace(/[^\d]/g, '') })}
              inputMode="numeric"
              placeholder="до сайта"
              aria-label={`Сдано до сайта: ${s}`}
              className="w-20 px-2 py-1 rounded-lg bg-white dark:bg-[#16213a] border border-slate-200 dark:border-white/15 text-xs text-slate-900 dark:text-white"
            />
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => void save()} className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer">
          Сохранить
        </button>
        {msg && <span className="text-xs text-emerald-600 dark:text-emerald-400">{msg}</span>}
      </div>
    </div>
  );
}
