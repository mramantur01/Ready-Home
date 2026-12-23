import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import type { Lang } from '../types.ts';
import { apiFetch } from '../apiClient.ts';

interface ChatMsg {
  id: string;
  at: string;
  from: 'client' | 'admin' | 'foreman';
  name: string;
  text: string;
}

const TEXT = {
  ru: { title: 'Чат по объекту', empty: 'Напишите вопрос — ответит менеджер или ваш прораб.', ph: 'Сообщение…', send: 'Отправить' },
  ky: { title: 'Объект боюнча чат', empty: 'Суроо жазыңыз — менеджер же прорабыңыз жооп берет.', ph: 'Билдирүү…', send: 'Жөнөтүү' },
  en: { title: 'Project chat', empty: 'Ask a question — the manager or your foreman will reply.', ph: 'Message…', send: 'Send' },
} as const;

// One thread per booking. `me` decides which messages are drawn on the right.
export function ProjectChat({
  bookingId,
  me,
  lang = 'ru',
  auth = 'none',
  defaultOpen = false,
}: {
  bookingId: string;
  me: ChatMsg['from'];
  lang?: Lang;
  auth?: 'client' | 'admin' | 'none';
  defaultOpen?: boolean;
}) {
  const t = TEXT[lang] || TEXT.ru;
  const [open, setOpen] = useState(defaultOpen);
  const [list, setList] = useState<ChatMsg[]>([]);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = () =>
      apiFetch<{ messages?: ChatMsg[] }>(`/api/chat?bookingId=${encodeURIComponent(bookingId)}`, { auth }).then((r) => {
        if (alive && r.ok && r.data.messages) setList(r.data.messages);
      });
    void load();
    const timer = window.setInterval(load, 20_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open, bookingId, auth]);

  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [list, open]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    const r = await apiFetch<{ messages?: ChatMsg[]; error?: string }>('/api/chat', {
      method: 'POST',
      auth,
      body: JSON.stringify({ bookingId, text }),
    });
    setBusy(false);
    if (r.ok && r.data.messages) {
      setList(r.data.messages);
      setText('');
      setErr('');
    } else setErr(r.data.error || 'Не отправилось.');
  };

  return (
    <div className="mt-3 rounded-xl border border-slate-200 dark:border-white/10">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white cursor-pointer"
      >
        <MessageCircle className="w-3.5 h-3.5 text-amber-500" /> {t.title}
        {list.length > 0 && <span className="text-slate-400 font-normal">· {list.length}</span>}
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          <div ref={box} className="max-h-64 overflow-y-auto space-y-1.5">
            {list.length === 0 && <div className="text-xs text-slate-500">{t.empty}</div>}
            {list.map((m) => (
              <div key={m.id} className={`flex ${m.from === me ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-xl px-2.5 py-1.5 text-xs ${
                    m.from === me ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <div className="text-[10px] opacity-70">
                    {m.name} · {new Date(m.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </div>
                  <div className="whitespace-pre-wrap break-words">{m.text}</div>
                </div>
              </div>
            ))}
          </div>
          <form onSubmit={send} className="flex gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={1000}
              placeholder={t.ph}
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-white dark:bg-[#16213a] border border-slate-200 dark:border-white/15 text-xs text-slate-900 dark:text-white"
            />
            <button type="submit" disabled={busy || !text.trim()} aria-label={t.send} className="px-3 py-2 rounded-lg bg-amber-500 text-slate-950 disabled:opacity-50 cursor-pointer">
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
          {err && <div className="text-xs text-rose-600">{err}</div>}
        </div>
      )}
    </div>
  );
}
