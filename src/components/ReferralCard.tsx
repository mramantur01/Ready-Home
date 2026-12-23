import { useState } from 'react';
import { Check, Copy, Gift, MessageCircle } from 'lucide-react';
import type { ReferralConfig } from '../types.ts';
import { referralCode } from '../data/referral.ts';
import { formatKgs } from '../i18n.ts';

// Client cabinet: personal "invite a friend" code and link.
export function ReferralCard({ phone, config }: { phone: string; config: ReferralConfig }) {
  const [copied, setCopied] = useState(false);
  if (!config.enabled) return null;
  const code = referralCode(phone);
  const link = `${window.location.origin}/?ref=${code}`;
  const text = `Делаю ремонт с READY HOME. По моему коду ${code} тебе скидка ${config.discountPercent}% на ремонт: ${link}`;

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
        <Gift className="w-4 h-4 text-emerald-500" /> Пригласите друга
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300">
        Другу — скидка <b>{config.discountPercent}%</b> на ремонт по вашему коду
        {config.bonusKgs > 0 ? (
          <>
            , вам — <b>{formatKgs(config.bonusKgs)}</b> после того, как он заключит договор
          </>
        ) : null}
        .
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="px-3 py-1.5 rounded-lg bg-white dark:bg-white/10 font-mono font-bold tracking-wider text-slate-900 dark:text-white">{code}</span>
        <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer">
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Скопировано' : 'Скопировать ссылку'}
        </button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-semibold"
        >
          <MessageCircle className="w-3.5 h-3.5" /> Отправить в WhatsApp
        </a>
      </div>
    </div>
  );
}
