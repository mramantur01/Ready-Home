import { useEffect, useState } from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import { apiFetch } from '../apiClient.ts';

type Status = { configured: boolean; fromEnv: boolean; hasToken: boolean; chatId: string };
type Chat = { id: string; name: string };

// Admin: connect Telegram alerts in three steps without touching Vercel.
export function TelegramSettings({ onTest }: { onTest: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [token, setToken] = useState('');
  const [bot, setBot] = useState('');
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const call = async <T,>(body: Record<string, string>) => {
    try {
      return await apiFetch<T & { error?: string }>('/api/admin/telegram', { method: 'POST', auth: 'admin', body: JSON.stringify(body) });
    } catch {
      return { ok: false, status: 0, data: { error: 'Нет связи с сервером.' } as T & { error?: string } };
    }
  };

  const load = async () => {
    const res = await call<Status>({ action: 'status' });
    if (res.ok) setStatus(res.data);
  };
  useEffect(() => {
    void load();
  }, []);

  const detect = async () => {
    setBusy('detect');
    setError('');
    setMsg('');
    const res = await call<{ bot: string; chats: Chat[] }>({ action: 'detect', token: token.trim() });
    setBusy('');
    if (!res.ok) return setError(res.data.error || 'Ошибка.');
    setBot(res.data.bot);
    setChats(res.data.chats);
    if (res.data.chats.length) setChatId(res.data.chats[res.data.chats.length - 1].id);
    else setMsg(`Бот @${res.data.bot} найден. Откройте его в Telegram, напишите любое сообщение и нажмите «Найти чат» ещё раз.`);
  };

  const save = async () => {
    setBusy('save');
    setError('');
    const res = await call<{ ok: boolean }>({ action: 'save', token: token.trim(), chatId });
    setBusy('');
    if (!res.ok) return setError(res.data.error || 'Ошибка.');
    setToken('');
    setMsg('Подключено! Проверьте Telegram — туда пришло сообщение.');
    await load();
  };

  const disconnect = async () => {
    if (!window.confirm('Отключить уведомления в Telegram?')) return;
    await call({ action: 'disconnect' });
    setMsg('Отключено.');
    await load();
  };

  const field = 'w-full px-3 py-2 rounded-xl bg-white dark:bg-[#16213a] border border-slate-200 dark:border-white/10 text-sm';

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4 space-y-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <Send className="w-4 h-4 text-sky-500" /> Уведомления о заявках в Telegram
      </div>

      {status?.configured ? (
        <div className="space-y-2">
          <p className="text-xs text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> Подключено{status.fromEnv ? ' (через настройки Vercel)' : ''} — новые заявки, отзывы и приёмка этапов приходят в Telegram.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onTest} className="px-3 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer">
              Отправить тестовое уведомление
            </button>
            {!status.fromEnv && (
              <button type="button" onClick={() => void disconnect()} className="px-3 py-2 rounded-xl border border-rose-500/50 text-rose-600 text-xs font-semibold cursor-pointer">
                Отключить
              </button>
            )}
          </div>
        </div>
      ) : (
        <ol className="space-y-3 text-sm text-slate-700 dark:text-slate-200 list-decimal pl-5">
          <li>
            Откройте в Telegram{' '}
            <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" className="text-sky-600 underline">
              @BotFather
            </a>
            , отправьте <b>/newbot</b>, придумайте имя (например «READY HOME заявки») и скопируйте токен, который он пришлёт.
          </li>
          <li className="space-y-2">
            <span>Вставьте токен сюда:</span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="123456789:AA…"
              aria-label="Токен Telegram-бота"
              className={field}
            />
          </li>
          <li className="space-y-2">
            <span>
              Откройте своего бота{bot ? <> (<a href={`https://t.me/${bot}`} target="_blank" rel="noopener noreferrer" className="text-sky-600 underline">@{bot}</a>)</> : ''}, нажмите <b>Start</b> и
              напишите ему любое сообщение. Затем:
            </span>
            <button
              type="button"
              disabled={!token.trim() || busy === 'detect'}
              onClick={() => void detect()}
              className="block px-4 py-2 rounded-xl border border-sky-500/60 text-sky-600 text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busy === 'detect' ? 'Ищем…' : 'Найти чат'}
            </button>
          </li>
          {chats.length > 0 && (
            <li className="space-y-2">
              <span>Куда присылать заявки:</span>
              <select value={chatId} onChange={(e) => setChatId(e.target.value)} className={field} aria-label="Чат для уведомлений">
                {chats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy === 'save'}
                onClick={() => void save()}
                className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {busy === 'save' ? 'Подключаем…' : 'Подключить и отправить тест'}
              </button>
            </li>
          )}
        </ol>
      )}
      {msg && <p className="text-xs text-emerald-600 dark:text-emerald-400">{msg}</p>}
      {error && (
        <p className="text-xs text-rose-500" role="alert">
          {error}
        </p>
      )}
      <p className="text-[11px] text-slate-500">Токен хранится только на сервере и больше нигде не показывается. Чтобы получать заявки в группу, добавьте бота в группу и напишите в ней сообщение.</p>
    </div>
  );
}
