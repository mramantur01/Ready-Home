import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { apiFetch } from '../apiClient.ts';

interface Row {
  masterId: string;
  name: string;
  enabled: boolean;
}

// Admin: give each foreman their own login for /prorab (only their projects, no prices).
export function ForemanAccess() {
  const [rows, setRows] = useState<Row[]>([]);
  const [shown, setShown] = useState<{ masterId: string; password: string } | null>(null);
  const [msg, setMsg] = useState('');

  const call = async (body: Record<string, unknown>) =>
    apiFetch<{ list?: Row[]; password?: string; error?: string }>('/api/admin/foreman-access', {
      method: 'POST',
      auth: 'admin',
      body: JSON.stringify(body),
    });

  const load = async () => {
    const res = await call({ action: 'list' });
    if (res.ok && res.data.list) setRows(res.data.list);
  };
  useEffect(() => {
    void load();
  }, []);

  const create = async (masterId: string) => {
    setMsg('');
    const res = await call({ action: 'create', masterId });
    if (res.ok && res.data.password) {
      setShown({ masterId, password: res.data.password });
      await load();
    } else setMsg(res.data.error || 'Ошибка.');
  };

  const revoke = async (masterId: string) => {
    const res = await call({ action: 'revoke', masterId });
    if (res.ok) {
      setShown(null);
      setMsg('Доступ отключён — прораб больше не сможет войти.');
      await load();
    }
  };

  const link = `${window.location.origin}/prorab`;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4 space-y-3 bg-slate-50 dark:bg-[#0f172a]">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <KeyRound className="w-4 h-4 text-amber-500" /> Доступ прорабов
      </div>
      <p className="text-xs text-slate-500">
        Прораб входит на <b>{link}</b> и видит только свои объекты (назначенные ему в заявках): адрес, телефон клиента, объёмы работ. Цены и оплаты
        ему не видны. Он может отмечать этапы «в работе / готово к приёмке» и загружать фото.
      </p>
      {msg && <div className="text-xs text-emerald-600 dark:text-emerald-400">{msg}</div>}
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.masterId} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-slate-900 dark:text-white min-w-32">{r.name}</span>
            <span className={r.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>{r.enabled ? 'вход включён' : 'нет входа'}</span>
            <button
              type="button"
              onClick={() => void create(r.masterId)}
              className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-semibold cursor-pointer"
            >
              {r.enabled ? 'Новый пароль' : 'Выдать пароль'}
            </button>
            {r.enabled && (
              <button type="button" onClick={() => void revoke(r.masterId)} className="px-2.5 py-1 rounded-lg border border-rose-400/50 text-rose-600 cursor-pointer">
                Отключить
              </button>
            )}
            {shown?.masterId === r.masterId && (
              <span className="basis-full mt-1 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-slate-800 dark:text-slate-100">
                Пароль: <b className="font-mono select-all">{shown.password}</b> — передайте прорабу лично. Он показан один раз.
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
