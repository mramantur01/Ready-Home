import { useEffect, useState } from 'react';
import { Camera, CheckCircle2, HardHat, LogOut, MapPin, Phone, Trash2 } from 'lucide-react';
import type { SiteContent } from '../types.ts';
import { apiFetch } from '../apiClient.ts';
import { compressImage } from '../lib/compressImage.ts';
import { ProjectChat } from './ProjectChat.tsx';

interface ForemanStage {
  id: string;
  name: string;
  status: 'planned' | 'in_progress' | 'ready' | 'accepted';
  photos: { id: string; at: string }[];
}
interface ForemanBooking {
  id: string;
  clientName: string;
  phone: string;
  complexOrDistrict: string;
  addressDetails?: string;
  areaSqm?: number;
  roomsCount?: number;
  date: string;
  time: string;
  status: string;
  comment?: string;
  works: { id: string; stage: string; name: string; qty: number; unit: string }[];
  stages: ForemanStage[];
}

const STAGE_LABEL: Record<ForemanStage['status'], string> = {
  planned: 'Запланирован',
  in_progress: 'В работе',
  ready: 'Ждёт приёмки клиентом',
  accepted: 'Принят клиентом',
};

// Foreman page (/prorab): own login, sees only their projects — no prices or payments.
export default function ForemanApp({ content }: { content: SiteContent }) {
  const [name, setName] = useState('');
  const [list, setList] = useState<ForemanBooking[] | null>(null);
  const [masterId, setMasterId] = useState(content.masters[0]?.id || '');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');

  const load = async () => {
    const res = await apiFetch<{ name?: string; bookings?: ForemanBooking[] }>('/api/foreman/bookings');
    if (res.ok && res.data.bookings) {
      setName(res.data.name || '');
      setList(res.data.bookings);
    } else {
      setList(null);
    }
  };

  useEffect(() => {
    document.title = 'Прораб — READY HOME';
    void load();
  }, []);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('login');
    setMsg('');
    const res = await apiFetch<{ ok?: boolean; error?: string }>('/api/foreman/login', {
      method: 'POST',
      body: JSON.stringify({ masterId, password }),
    });
    setBusy('');
    if (res.ok) {
      setPassword('');
      await load();
    } else setMsg(res.data.error || 'Не удалось войти.');
  };

  const logout = async () => {
    await apiFetch('/api/foreman/login', { method: 'POST', body: JSON.stringify({ action: 'logout' }) });
    setList(null);
  };

  const patchStage = async (bookingId: string, stageId: string, body: Record<string, unknown>) => {
    const res = await apiFetch<{ booking?: ForemanBooking; error?: string }>('/api/foreman/stage', {
      method: 'PATCH',
      body: JSON.stringify({ bookingId, stageId, ...body }),
    });
    if (res.ok && res.data.booking) {
      setList((l) => (l ? l.map((b) => (b.id === bookingId ? res.data.booking! : b)) : l));
      return true;
    }
    setMsg(res.data.error || 'Ошибка.');
    return false;
  };

  const upload = async (bookingId: string, stageId: string, files: FileList | null) => {
    if (!files?.length) return;
    setBusy(stageId);
    setMsg('');
    const ids: string[] = [];
    for (const file of Array.from(files).slice(0, 10)) {
      try {
        const data = await compressImage(file);
        const res = await apiFetch<{ id?: string; error?: string }>('/api/photos', { method: 'POST', body: JSON.stringify({ data }) });
        if (res.ok && res.data.id) ids.push(res.data.id);
        else setMsg(res.data.error || 'Фото не загрузилось.');
      } catch {
        setMsg('Не удалось обработать фото.');
      }
    }
    if (ids.length && (await patchStage(bookingId, stageId, { addPhotos: ids }))) setMsg(`Загружено фото: ${ids.length}. Клиент видит их в кабинете.`);
    setBusy('');
  };

  const card = 'rounded-2xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-white/10 p-4';
  const btn = 'px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0b1220] text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-10 bg-white/90 dark:bg-[#0b1220]/90 backdrop-blur border-b border-slate-200 dark:border-white/10">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center gap-3">
          <HardHat className="w-5 h-5 text-amber-500" />
          <div className="font-bold">READY HOME · прораб</div>
          {list && (
            <button type="button" onClick={logout} className="ml-auto inline-flex items-center gap-1 text-xs text-slate-500 cursor-pointer">
              <LogOut className="w-4 h-4" /> Выйти
            </button>
          )}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-5 space-y-4">
        {msg && <div className="text-sm rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2">{msg}</div>}

        {!list ? (
          <form onSubmit={login} className={`${card} space-y-3 max-w-sm mx-auto`}>
            <div className="font-semibold">Вход для прораба</div>
            <p className="text-xs text-slate-500">Пароль выдаёт администратор в админке → Мастера → Доступ прораба.</p>
            <label className="block text-xs text-slate-500">
              Кто вы
              <select
                value={masterId}
                onChange={(e) => setMasterId(e.target.value)}
                className="mt-1 w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#192540] border border-slate-200 dark:border-white/15 text-sm text-slate-900 dark:text-white"
              >
                {content.masters.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-slate-500">
              Пароль
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#192540] border border-slate-200 dark:border-white/15 text-sm text-slate-900 dark:text-white"
              />
            </label>
            <button type="submit" disabled={!password || busy === 'login'} className={`${btn} w-full bg-amber-500 text-slate-950 py-3`}>
              {busy === 'login' ? 'Входим…' : 'Войти'}
            </button>
          </form>
        ) : (
          <>
            <div className="text-sm text-slate-500">
              {name}, ваши объекты: <b className="text-slate-900 dark:text-white">{list.length}</b>
            </div>
            {list.length === 0 && <div className={`${card} text-sm text-slate-500`}>Пока нет назначенных объектов.</div>}
            {list.map((b) => (
              <section key={b.id} className={`${card} space-y-3`}>
                <div>
                  <div className="font-semibold">
                    <span className="text-amber-500 tabular-nums mr-1">{b.id}</span> {b.clientName}
                  </div>
                  <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1 mt-1">
                    <a href={`tel:${b.phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                      <Phone className="w-3.5 h-3.5" /> {b.phone}
                    </a>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" /> {b.complexOrDistrict}
                      {b.addressDetails ? `, ${b.addressDetails}` : ''}
                    </span>
                    {b.areaSqm ? <span>{b.areaSqm} м²</span> : null}
                    <span>
                      Замер: {b.date} {b.time}
                    </span>
                  </div>
                  {b.comment && <div className="text-xs mt-1 text-slate-600 dark:text-slate-300">Комментарий: {b.comment}</div>}
                </div>

                {b.works.length > 0 && (
                  <details className="text-xs">
                    <summary className="cursor-pointer font-medium">Объёмы работ ({b.works.length})</summary>
                    <ul className="mt-2 space-y-0.5">
                      {b.works.map((w) => (
                        <li key={w.id} className="flex justify-between gap-2">
                          <span>{w.name}</span>
                          <span className="tabular-nums text-slate-500 shrink-0">
                            {w.qty} {w.unit}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {b.stages.length === 0 ? (
                  <div className="text-xs text-slate-500">Администратор ещё не открыл ход работ по этому объекту.</div>
                ) : (
                  <div className="space-y-2">
                    {b.stages.map((st) => (
                      <div key={st.id} className="rounded-xl border border-slate-200 dark:border-white/10 p-3 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="font-medium text-sm">{st.name}</div>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10">{STAGE_LABEL[st.status]}</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {st.status === 'planned' && (
                            <button type="button" className={`${btn} bg-slate-900 text-white dark:bg-white dark:text-slate-900`} onClick={() => void patchStage(b.id, st.id, { status: 'in_progress' })}>
                              Начали
                            </button>
                          )}
                          {(st.status === 'planned' || st.status === 'in_progress') && (
                            <button type="button" className={`${btn} bg-emerald-600 text-white inline-flex items-center gap-1`} onClick={() => void patchStage(b.id, st.id, { status: 'ready' })}>
                              <CheckCircle2 className="w-3.5 h-3.5" /> Готово к приёмке
                            </button>
                          )}
                          {st.status !== 'accepted' && (
                            <label className={`${btn} border border-slate-300 dark:border-white/20 inline-flex items-center gap-1`}>
                              <Camera className="w-3.5 h-3.5" /> {busy === st.id ? 'Загружаем…' : 'Фото'}
                              <input type="file" accept="image/*" multiple className="hidden" disabled={busy === st.id} onChange={(e) => void upload(b.id, st.id, e.target.files)} />
                            </label>
                          )}
                        </div>
                        {st.photos.length > 0 && (
                          <div className="flex gap-2 overflow-x-auto">
                            {st.photos.map((ph) => (
                              <div key={ph.id} className="relative shrink-0">
                                <img src={`/api/photo/${ph.id}`} alt="" loading="lazy" className="w-20 h-20 object-cover rounded-lg" />
                                {st.status !== 'accepted' && (
                                  <button
                                    type="button"
                                    aria-label="Удалить фото"
                                    onClick={() => void patchStage(b.id, st.id, { removePhoto: ph.id })}
                                    className="absolute top-1 right-1 p-1 rounded-md bg-black/60 text-white cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <ProjectChat bookingId={b.id} me="foreman" />
              </section>
            ))}
          </>
        )}
      </main>
    </div>
  );
}
