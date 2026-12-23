import { useState } from 'react';
import { CalendarDays, Check, Copy } from 'lucide-react';
import type { MasterItem } from '../types.ts';
import { apiFetch } from '../apiClient.ts';

// Admin: private calendar links (all visits, or one foreman's) to add to Google Calendar / iPhone.
export function CalendarLinks({ masters }: { masters: MasterItem[] }) {
  const [key, setKey] = useState('');
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async (reset = false) => {
    if (reset && !window.confirm('Сделать новые ссылки? Старые перестанут работать у всех, кому вы их дали.')) return;
    setBusy(true);
    const res = await apiFetch<{ key?: string }>('/api/admin/calendar', {
      method: 'POST',
      auth: 'admin',
      body: JSON.stringify({ action: reset ? 'reset' : 'get' }),
    });
    setBusy(false);
    if (res.ok && res.data.key) setKey(res.data.key);
  };

  const url = (master?: string) =>
    `${window.location.origin}/api/calendar.ics?key=${key}${master ? `&master=${encodeURIComponent(master)}` : ''}`;

  const copy = async (u: string) => {
    try {
      await navigator.clipboard.writeText(u);
      setCopied(u);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      window.prompt('Скопируйте ссылку', u);
    }
  };

  const rows: Array<[string, string | undefined]> = [['Все замеры', undefined], ...masters.map((m) => [m.name, m.id] as [string, string])];

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4 space-y-3 mb-4 text-sm">
      <div className="font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
        <CalendarDays className="w-4 h-4 text-amber-500" /> Календарь замеров для прорабов
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Замеры из заявок сами появляются в Google Календаре или на iPhone. Google Календарь: «Другие календари» → «+» →
        «Добавить по URL» → вставьте ссылку. iPhone: Настройки → Календарь → Учётные записи → Добавить → Другое →
        «Подписной календарь». Ссылки секретные — давайте их только своим сотрудникам.
      </p>
      {!key ? (
        <button type="button" disabled={busy} onClick={() => void load()} className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer">
          {busy ? 'Загружаем…' : 'Показать ссылки'}
        </button>
      ) : (
        <div className="space-y-1.5">
          {rows.map(([label, id]) => {
            const u = url(id);
            return (
              <div key={label} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/5">
                <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">{label}</span>
                <button type="button" onClick={() => void copy(u)} className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400 cursor-pointer">
                  {copied === u ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied === u ? 'Скопировано' : 'Копировать ссылку'}
                </button>
              </div>
            );
          })}
          <button type="button" onClick={() => void load(true)} className="text-[11px] text-rose-500 underline cursor-pointer">
            Сделать новые ссылки (старые перестанут работать)
          </button>
        </div>
      )}
    </div>
  );
}
