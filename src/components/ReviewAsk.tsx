import { Star } from 'lucide-react';
import type { ContactsConfig, Lang } from '../types.ts';

const TEXT = {
  ru: { title: 'Как вам ремонт?', body: 'Ваш отзыв помогает другим выбрать мастеров. Это займёт минуту.', site: 'Отзыв на сайте' },
  ky: { title: 'Ремонт жактыбы?', body: 'Пикириңиз башкаларга уста тандоого жардам берет. Бир мүнөт гана.', site: 'Сайтта пикир' },
  en: { title: 'How was the renovation?', body: 'Your review helps others choose. It takes a minute.', site: 'Review on the site' },
} as const;

// Client cabinet, after handover: one tap to leave a review on the site, 2GIS or Google.
export function ReviewAsk({ contacts, lang, onSiteReview }: { contacts: ContactsConfig; lang: Lang; onSiteReview: () => void }) {
  const t = TEXT[lang] || TEXT.ru;
  const btn = 'inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer';
  return (
    <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
        <Star className="w-4 h-4 text-amber-500 fill-amber-500" /> {t.title}
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{t.body}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={onSiteReview} className={`${btn} bg-amber-500 text-slate-950`}>
          {t.site}
        </button>
        {contacts.twoGisUrl && (
          <a href={contacts.twoGisUrl} target="_blank" rel="noopener noreferrer" className={`${btn} bg-emerald-600 text-white`}>
            2ГИС
          </a>
        )}
        {contacts.googleMapsUrl && (
          <a href={contacts.googleMapsUrl} target="_blank" rel="noopener noreferrer" className={`${btn} bg-white text-slate-900 border border-slate-200`}>
            Google
          </a>
        )}
      </div>
    </div>
  );
}
