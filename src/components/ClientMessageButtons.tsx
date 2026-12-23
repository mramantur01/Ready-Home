import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import type { BookingRecord, ContactsConfig } from '../types.ts';

// CRM: one-tap WhatsApp messages to the client with ready texts (opens WhatsApp, nothing is sent automatically).
export function ClientMessageButtons({ booking, contacts }: { booking: BookingRecord; contacts: ContactsConfig }) {
  const [open, setOpen] = useState(false);
  const site = window.location.origin;
  const first = booking.clientName.split(' ')[0];
  const readyStage = booking.project?.stages.find((s) => s.status === 'ready');
  const templates: Array<[string, string]> = [
    [
      'Подтвердить замер',
      booking.date
        ? `Здравствуйте, ${first}! Это READY HOME. Подтверждаем бесплатный замер ${booking.date} в ${booking.time} по заявке ${booking.id}. Если планы изменятся — напишите нам.`
        : `Здравствуйте, ${first}! Это READY HOME, получили вашу заявку ${booking.id}. Когда вам удобно принять замерщика?`,
    ],
    [
      'Этап готов',
      `Здравствуйте, ${first}! Этап «${readyStage?.name || 'ремонта'}» по заявке ${booking.id} готов. Посмотрите фото и примите его в личном кабинете: ${site}`,
    ],
    [
      'Попросить отзыв',
      `Здравствуйте, ${first}! Спасибо, что выбрали READY HOME. Будем очень благодарны за отзыв — это займёт минуту:${
        contacts.twoGisUrl ? ` 2ГИС: ${contacts.twoGisUrl}` : ''
      }${contacts.googleMapsUrl ? ` Google: ${contacts.googleMapsUrl}` : ''} или на сайте: ${site}/#reviews`,
    ],
  ];
  const phone = booking.phone.replace(/\D/g, '');

  return (
    <span className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/50 text-emerald-600 dark:text-emerald-400 text-xs font-semibold cursor-pointer"
      >
        <MessageCircle className="w-3.5 h-3.5" /> Написать
      </button>
      {open && (
        <span className="absolute right-0 z-20 mt-1 w-52 rounded-xl bg-white dark:bg-[#192540] border border-slate-200 dark:border-white/10 shadow-xl p-1 flex flex-col">
          {templates.map(([label, text]) => (
            <a
              key={label}
              href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="px-3 py-2 rounded-lg text-xs text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/5"
            >
              {label}
            </a>
          ))}
        </span>
      )}
    </span>
  );
}
