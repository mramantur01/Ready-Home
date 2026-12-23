import { useState } from 'react';
import { FileText, FolderOpen } from 'lucide-react';
import type { BookingRecord, Lang, SiteContent } from '../types.ts';
import { buildStageActHtml, openContract, openHtmlDocument } from '../data/contractPrint.ts';
import { openPrintableEstimate } from '../data/estimatePrint.ts';

const TEXT = {
  ru: {
    title: 'Документы',
    estimate: 'Смета (PDF)',
    contract: 'Проект договора',
    act: 'Акт приёмки',
    warranty: 'Гарантийный сертификат',
    blocked: 'Разрешите всплывающие окна для этого сайта, чтобы открыть документ.',
    hint: 'Документ откроется в новой вкладке — его можно сохранить в PDF или распечатать.',
  },
  ky: {
    title: 'Документтер',
    estimate: 'Смета (PDF)',
    contract: 'Келишимдин долбоору',
    act: 'Кабыл алуу актысы',
    warranty: 'Кепилдик сертификаты',
    blocked: 'Документти ачуу үчүн калкып чыгуучу терезелерге уруксат бериңиз.',
    hint: 'Документ жаңы өтмөктө ачылат — аны PDF кылып сактоого же басып чыгарууга болот.',
  },
  en: {
    title: 'Documents',
    estimate: 'Estimate (PDF)',
    contract: 'Draft contract',
    act: 'Acceptance act',
    warranty: 'Warranty certificate',
    blocked: 'Allow pop-ups for this site to open the document.',
    hint: 'The document opens in a new tab — save it as PDF or print it.',
  },
} as const;

// Client cabinet: everything on paper for one project in one place.
export function ClientDocuments({
  booking: b,
  content,
  lang,
  onWarranty,
}: {
  booking: BookingRecord;
  content: SiteContent;
  lang: Lang;
  onWarranty: () => void;
}) {
  const t = TEXT[lang] || TEXT.ru;
  const [msg, setMsg] = useState('');
  const accepted = (b.project?.stages || []).filter((s) => s.status === 'accepted');
  const showContract = b.status !== 'pending' && b.status !== 'cancelled';
  if (!b.workEstimate && !showContract && !accepted.length && b.status !== 'completed') return null;

  const open = (ok: boolean) => setMsg(ok ? '' : t.blocked);
  const chip =
    'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-amber-500/60 cursor-pointer';

  return (
    <div className="mt-3 rounded-xl bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-white/10 p-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
        <FolderOpen className="w-3.5 h-3.5 text-amber-500" /> {t.title}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {b.workEstimate && (
          <button
            type="button"
            className={chip}
            onClick={() => open(openPrintableEstimate(b.workEstimate!, content.contacts, `${window.location.origin}/#estimate`, content.finishCatalog))}
          >
            <FileText className="w-3.5 h-3.5" /> {t.estimate}
          </button>
        )}
        {showContract && (
          <button
            type="button"
            className={chip}
            onClick={() => {
              openContract(b, content);
              setMsg('');
            }}
          >
            <FileText className="w-3.5 h-3.5" /> {t.contract}
          </button>
        )}
        {accepted.map((s) => (
          <button key={s.id} type="button" className={chip} onClick={() => open(openHtmlDocument(buildStageActHtml(b, s.id, content)))}>
            <FileText className="w-3.5 h-3.5" /> {t.act}: {s.name}
          </button>
        ))}
        {b.status === 'completed' && (
          <button type="button" className={chip} onClick={onWarranty}>
            <FileText className="w-3.5 h-3.5" /> {t.warranty}
          </button>
        )}
      </div>
      <p className="mt-2 text-[11px] text-slate-500">{msg || t.hint}</p>
    </div>
  );
}
