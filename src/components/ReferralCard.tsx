import { useState } from 'react';
import { Check, Copy, Gift, MessageCircle } from 'lucide-react';
import type { Lang, ReferralConfig } from '../types.ts';

const T = {
  ru: { title: 'Пригласите друга', friend: 'Другу — скидка', onCode: 'на ремонт по вашему коду', you: ', вам —', after: 'после того, как он заключит договор', copy: 'Скопировать ссылку', copied: 'Скопировано', wa: 'Отправить в WhatsApp', msg: (c: string, d: number, l: string) => `Делаю ремонт с READY HOME. По моему коду ${c} тебе скидка ${d}% на ремонт: ${l}` },
  ky: { title: 'Досуңузду чакырыңыз', friend: 'Досуңузга —', onCode: 'арзандатуу сиздин код менен', you: ', сизге —', after: 'ал келишим түзгөндөн кийин', copy: 'Шилтемени көчүрүү', copied: 'Көчүрүлдү', wa: 'WhatsApp аркылуу жөнөтүү', msg: (c: string, d: number, l: string) => `READY HOME менен оңдоо жасап жатам. Менин ${c} кодум менен сага ${d}% арзандатуу: ${l}` },
  en: { title: 'Invite a friend', friend: 'Your friend gets', onCode: 'off with your code', you: ', you get', after: 'once they sign a contract', copy: 'Copy link', copied: 'Copied', wa: 'Send on WhatsApp', msg: (c: string, d: number, l: string) => `I'm renovating with READY HOME. With my code ${c} you get ${d}% off: ${l}` },
} as const;
import { referralCode } from '../data/referral.ts';
import { formatKgs } from '../i18n.ts';

// Client cabinet: personal "invite a friend" code and link.
export function ReferralCard({ phone, config, lang }: { phone: string; config: ReferralConfig; lang: Lang }) {
  const t = T[lang];
  const [copied, setCopied] = useState(false);
  if (!config.enabled) return null;
  const code = referralCode(phone);
  const link = `${window.location.origin}/?ref=${code}`;
  const text = t.msg(code, config.discountPercent, link);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2">
      <div className="font-semibold text-sm text-slate-900 dark:text-white inline-flex items-center gap-2">
        <Gift className="w-4 h-4 text-emerald-500" /> {t.title}
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300">
        {t.friend} <b>{config.discountPercent}%</b> {t.onCode}
        {config.bonusKgs > 0 ? (
          <>
            {t.you} <b>{formatKgs(config.bonusKgs)}</b> {t.after}
          </>
        ) : null}
        .
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="px-3 py-1.5 rounded-lg bg-white dark:bg-white/10 font-mono font-bold tracking-wider text-slate-900 dark:text-white">{code}</span>
        <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer">
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? t.copied : t.copy}
        </button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-semibold"
        >
          <MessageCircle className="w-3.5 h-3.5" /> {t.wa}
        </a>
      </div>
    </div>
  );
}
