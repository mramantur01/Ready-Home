import { AlertTriangle } from 'lucide-react';
import type { ReviewItem, SiteContent } from '../types.ts';
import { DEFAULT_REVIEWS, DEFAULT_SITE_CONTENT } from '../data/defaultContent.ts';

// The site started from AI Studio sample content. This lists what is still the sample
// (contacts, team, reviews, promos, portfolio) so the studio can replace it with real data.
export function PlaceholderChecklist({
  content,
  reviews,
  goTo,
}: {
  content: SiteContent;
  reviews: ReviewItem[];
  goTo: (tab: 'contacts' | 'masters' | 'reviews' | 'promos' | 'portfolio' | 'site') => void;
}) {
  const d = DEFAULT_SITE_CONTENT;
  const items: Array<{ label: string; tab: Parameters<typeof goTo>[0] }> = [];
  if (content.contacts.phone === d.contacts.phone) items.push({ label: `Телефон ${d.contacts.phone}`, tab: 'contacts' });
  if (content.contacts.address.ru === d.contacts.address.ru) items.push({ label: 'Адрес шоурума', tab: 'contacts' });
  if (content.contacts.whatsapp === d.contacts.whatsapp) items.push({ label: 'Номер WhatsApp', tab: 'contacts' });
  if (content.contacts.telegram === d.contacts.telegram || content.contacts.instagram === d.contacts.instagram)
    items.push({ label: 'Telegram и Instagram', tab: 'contacts' });
  const sampleMasters = content.masters.filter((m) => d.masters.some((x) => x.name === m.name)).length;
  if (sampleMasters) items.push({ label: `Мастера-примеры: ${sampleMasters}`, tab: 'masters' });
  const sampleReviews = reviews.filter((r) => DEFAULT_REVIEWS.some((x) => x.id === r.id)).length;
  if (sampleReviews) items.push({ label: `Отзывы-примеры: ${sampleReviews}`, tab: 'reviews' });
  const samplePromos = content.promos.filter((p) => d.promos.some((x) => x.code === p.code)).length;
  if (samplePromos) items.push({ label: `Акции-примеры: ${samplePromos}`, tab: 'promos' });
  const sampleBA = content.beforeAfter.filter((b) => d.beforeAfter.some((x) => x.id === b.id)).length;
  if (sampleBA) items.push({ label: `Объекты «до/после»-примеры: ${sampleBA}`, tab: 'portfolio' });
  if (content.tickerText.ru === d.tickerText.ru) items.push({ label: 'Бегущая строка', tab: 'site' });

  if (items.length === 0) return null;
  return (
    <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4" /> На сайте ещё есть примерные данные — замените их на настоящие
      </div>
      <p className="text-xs text-amber-900/80 dark:text-amber-100/80">
        Клиенты видят и звонят по этим контактам, а выдуманные отзывы и цифры подрывают доверие. Нажмите на пункт, чтобы
        открыть нужную вкладку, затем «Сохранить сайт».
      </p>
      <div className="flex flex-wrap gap-2">
        {items.map((i) => (
          <button
            key={i.label}
            type="button"
            onClick={() => goTo(i.tab)}
            className="px-2.5 py-1 rounded-lg bg-white/70 dark:bg-white/10 text-xs font-medium text-slate-800 dark:text-slate-100 border border-amber-500/30 cursor-pointer"
          >
            {i.label} →
          </button>
        ))}
      </div>
    </div>
  );
}
