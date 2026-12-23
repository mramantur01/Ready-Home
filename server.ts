import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import {
  authDelay,
  clampStr,
  clearAuthCookie,
  extractSession,
  hashPassword,
  normalizePhone,
  sanitizeUrl,
  setAuthCookie,
  signSessionToken,
  timingSafeStringCompare,
  verifyPassword,
} from './server/auth.ts';
import {
  exportBackup,
  getDb,
  type DatabaseState,
  deletePhoto,
  getPhoto,
  getStats,
  clearFails,
  failCount,
  getSecret,
  hitLimit,
  recordFail,
  incrStat,
  setSecret,
  putPhoto,
  readExtra,
  writeExtra,
  listBackups,
  readBackup,
  saveDb,
  STAT_EVENTS,
  storeDailyBackup,
  type StatEvent,
} from './server/storage.ts';
import type {
  BookingRecord,
  BookingStatus,
  LocalizedText,
  MaterialTier,
  PropertyType,
  SiteContent,
  Visual3DConfig,
} from './src/types.ts';
import type { ExpenseKind, FinanceReport, FinanceRow, ObjectExpense, PayoutRow, ApartmentLayout, FinishGroupConfig, ProjectProgress, ProjectStageStatus, ScheduleConfig, FinishOptionConfig, ReviewItem, WorkBasis, WorkEstimate, WorkItem, WorkSelection, WorkStageId, WorkUnit } from './src/types.ts';
import { calculateRenovationEstimate } from './src/data/defaultContent.ts';
import {
  clampParams,
  computeWorkEstimate,
  formatWorkEstimateText,
  WORK_BASIS_LABELS,
  WORK_STAGES,
} from './src/data/workCatalog.ts';
import { FINISH_GROUPS, sanitizeFinishes } from './src/data/finishCatalog.ts';
import { buildSlots, isSlotFree } from './src/data/schedule.ts';
import { referralCode } from './src/data/referral.ts';
import { TYPICAL_LAYOUTS } from './src/data/layoutCatalog.ts';
import { checklistFor } from './src/data/acceptanceChecklist.ts';
import { aiEnabled, chat as aiChat, designFromPhoto, resetAiKeyCache, testKey, type ChatMessage } from './server/ai.ts';

const CLIENT_COOKIE = 'rh_client_session';
const FOREMAN_COOKIE = 'rh_foreman_session';
const FOREMAN_TTL_SEC = 14 * 24 * 60 * 60; // two weeks on the foreman's phone
const ADMIN_COOKIE = 'rh_admin_session';
const CLIENT_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
const ADMIN_TTL_SEC = 12 * 60 * 60; // 12 hours

const VALID_STATUSES: BookingStatus[] = ['pending', 'in_progress', 'handover', 'completed', 'cancelled'];
const VALID_PROPERTIES: PropertyType[] = ['newbuild', 'secondary', 'house', 'commercial'];
const VALID_TIERS: MaterialTier[] = ['standard', 'comfort', 'premium'];

function sanitizeLoc(input: unknown, fallback: LocalizedText, maxLen = 400): LocalizedText {
  if (!input || typeof input !== 'object') return fallback;
  const obj = input as Record<string, unknown>;
  return {
    ru: clampStr(obj.ru, maxLen) || fallback.ru,
    ky: clampStr(obj.ky, maxLen) || fallback.ky,
    en: clampStr(obj.en, maxLen) || fallback.en,
  };
}

async function telegramSettings(): Promise<{ token: string; chatId: string; fromEnv: boolean }> {
  const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const envChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (envToken && envChat) return { token: envToken, chatId: envChat, fromEnv: true };
  return { token: (await getSecret('telegram_token')).trim(), chatId: (await getSecret('telegram_chat')).trim(), fromEnv: false };
}

async function sendTelegramNotification(text: string): Promise<{ sent: boolean; reason?: string }> {
  const { token, chatId } = await telegramSettings();
  if (!token || !chatId) {
    return { sent: false, reason: 'not_configured' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    return { sent: res.ok, reason: res.ok ? undefined : `http_${res.status}` };
  } catch {
    return { sent: false, reason: 'network_error' };
  }
}

const STAGE_IDS = new Set<WorkStageId>(WORK_STAGES.map((s) => s.id));
const BASIS_IDS = new Set<WorkBasis>(Object.keys(WORK_BASIS_LABELS) as WorkBasis[]);
const UNIT_IDS = new Set<WorkUnit>(['m2', 'm', 'pcs']);

function sanitizePrice(v: unknown): number {
  return Math.max(0, Math.min(1_000_000, Math.round(Number(v) || 0)));
}

function sanitizePriceList(input: unknown[]): WorkItem[] {
  const seen = new Set<string>();
  const out: WorkItem[] = [];
  for (const [idx, raw] of input.slice(0, 120).entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const it = raw as Partial<WorkItem>;
    const id = clampStr(it.id, 40) || `w-${Date.now()}-${idx}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const mat = (it.materialPrice || {}) as Partial<Record<MaterialTier, unknown>>;
    out.push({
      id,
      stage: STAGE_IDS.has(it.stage as WorkStageId) ? (it.stage as WorkStageId) : 'walls_finish',
      name: withRuFallback(sanitizeLoc(it.name, { ru: 'Работа', ky: '', en: '' }, 160)),
      unit: UNIT_IDS.has(it.unit as WorkUnit) ? (it.unit as WorkUnit) : 'm2',
      basis: BASIS_IDS.has(it.basis as WorkBasis) ? (it.basis as WorkBasis) : 'floor',
      workPrice: sanitizePrice(it.workPrice),
      materialPrice: {
        standard: sanitizePrice(mat.standard),
        comfort: sanitizePrice(mat.comfort),
        premium: sanitizePrice(mat.premium),
      },
      enabledByDefault: Boolean(it.enabledByDefault),
      secondaryOnly: Boolean(it.secondaryOnly) || undefined,
    });
  }
  return out;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function sanitizeLayouts(input: unknown[]): ApartmentLayout[] {
  const out: ApartmentLayout[] = [];
  for (const [idx, raw] of input.slice(0, 60).entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const l = raw as Partial<ApartmentLayout>;
    const id = /^[A-Za-z0-9_-]{1,40}$/.test(String(l.id)) ? String(l.id) : `lay-${Date.now()}-${idx}`;
    const photo = sanitizeUrl(l.planImage, '');
    out.push({
      id,
      series: clampStr(l.series, 80) || 'Планировка',
      rooms: Math.max(1, Math.min(5, Math.round(Number(l.rooms) || 1))),
      areaSqm: Math.max(18, Math.min(400, Math.round((Number(l.areaSqm) || 40) * 10) / 10)),
      ceilingHeight: Math.max(2.4, Math.min(4, Math.round((Number(l.ceilingHeight) || 2.7) * 100) / 100)),
      bathrooms: Math.max(1, Math.min(3, Math.round(Number(l.bathrooms) || 1))),
      propertyType: l.propertyType === 'secondary' ? 'secondary' : 'newbuild',
      planImage: photo || undefined,
    });
  }
  return out;
}

function sanitizeSchedule(raw: Partial<ScheduleConfig>, cur: ScheduleConfig): ScheduleConfig {
  const workDays = (Array.isArray(raw.workDays) ? raw.workDays : cur.workDays)
    .map((d) => Math.round(Number(d)))
    .filter((d, i, a) => d >= 0 && d <= 6 && a.indexOf(d) === i)
    .sort();
  const slots = (Array.isArray(raw.slots) ? raw.slots : cur.slots)
    .map((t) => String(t))
    .filter((t, i, a) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t) && a.indexOf(t) === i)
    .sort()
    .slice(0, 24);
  const blockedDates = (Array.isArray(raw.blockedDates) ? raw.blockedDates : cur.blockedDates)
    .map((d) => String(d))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .slice(0, 100);
  return {
    workDays,
    slots: slots.length ? slots : cur.slots,
    perSlot: Math.max(1, Math.min(20, Math.round(Number(raw.perSlot) || cur.perSlot))),
    blockedDates,
    leadHours: Math.max(0, Math.min(72, Math.round(Number(raw.leadHours ?? cur.leadHours)))),
  };
}

const STAGE_STATUSES: ProjectStageStatus[] = ['planned', 'in_progress', 'ready', 'accepted'];

function sanitizeProject(raw: unknown, current?: ProjectProgress): ProjectProgress | undefined {
  if (!raw || typeof raw !== 'object') return current;
  const r = raw as Partial<ProjectProgress>;
  if (!Array.isArray(r.stages)) return current;
  return {
    startedAt: current?.startedAt || new Date().toISOString(),
    stages: r.stages.slice(0, 20).map((st, idx) => {
      const prev = current?.stages.find((c) => c.id === st?.id);
      const status = STAGE_STATUSES.includes(st?.status as ProjectStageStatus) ? (st.status as ProjectStageStatus) : 'planned';
      return {
        id: /^[A-Za-z0-9_-]{1,40}$/.test(String(st?.id)) ? String(st.id) : `st-${idx}`,
        name: clampStr(st?.name, 120) || `Этап ${idx + 1}`,
        amountKgs: Math.max(0, Math.min(1_000_000_000, Math.round(Number(st?.amountKgs) || 0))),
        paidKgs: Math.max(0, Math.min(1_000_000_000, Math.round(Number(st?.paidKgs) || 0))),
        status,
        // acceptance is recorded by the client's own action; keep the original time
        acceptedAt: status === 'accepted' ? prev?.acceptedAt || new Date().toISOString() : undefined,
        photos: (Array.isArray(st?.photos) ? st.photos : [])
          .filter((ph) => ph && /^[a-f0-9]{32}$/.test(String(ph.id)))
          .slice(0, 60)
          .map((ph) => ({ id: String(ph.id), caption: clampStr(ph.caption, 140) || undefined, at: clampStr(ph.at, 30) || new Date().toISOString() })),
      };
    }),
  };
}

function withRuFallback(name: LocalizedText): LocalizedText {
  return { ru: name.ru, ky: name.ky || name.ru, en: name.en || name.ru };
}

// Admin-edited colour/material catalog. Groups and the jobs they attach to are fixed by the
// site; the studio edits the options (name, colour, photo, surcharge).
function sanitizeFinishCatalog(input: unknown[], current: FinishGroupConfig[]): FinishGroupConfig[] {
  return FINISH_GROUPS.map((base) => {
    const raw = input.find((g) => g && typeof g === 'object' && (g as { id?: unknown }).id === base.id) as
      | Partial<FinishGroupConfig>
      | undefined;
    if (!raw || !Array.isArray(raw.options)) {
      return current.find((g) => g.id === base.id) || base;
    }
    const seen = new Set<string>();
    const options: FinishOptionConfig[] = [];
    for (const [idx, o] of raw.options.slice(0, 40).entries()) {
      if (!o || typeof o !== 'object') continue;
      let id = clampStr(o.id, 40);
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id)) id = `opt-${Date.now()}-${idx}`;
      seen.add(id);
      const photo = sanitizeUrl(o.photo, '');
      options.push({
        id,
        name: withRuFallback(sanitizeLoc(o.name, { ru: 'Вариант', ky: '', en: '' }, 80)),
        color: HEX.test(String(o.color)) ? String(o.color) : '#cccccc',
        accent: HEX.test(String(o.accent)) ? String(o.accent) : undefined,
        photo: photo || undefined,
        surcharge: sanitizePrice(o.surcharge) || undefined,
      });
    }
    return { ...base, options: options.length ? options : base.options };
  });
}

// Itemized estimate: recompute from the studio's own price list so the client
// cannot send arbitrary totals.
function recomputeEstimate(content: SiteContent, rawWork: unknown): WorkEstimate | undefined {
  if (!rawWork || typeof rawWork !== 'object') return undefined;
  const raw = rawWork as { params?: unknown; selections?: unknown; finishes?: unknown };
  if (!Array.isArray(raw.selections)) return undefined;
  const params = clampParams((raw.params || {}) as Record<string, never>);
  const selections: WorkSelection[] = (raw.selections as unknown[])
    .slice(0, 120)
    .filter((s): s is { id: unknown; qty: unknown } => Boolean(s) && typeof s === 'object')
    .map((s) => ({ id: clampStr(s.id, 40), qty: Number(s.qty) || 0 }))
    .filter((s) => s.id);
  const catalog = content.finishCatalog;
  const finishes = sanitizeFinishes(raw.finishes, catalog);
  const selectedIds = new Set(selections.map((x) => x.id));
  // Keep colour choices only for jobs that are actually in the estimate.
  for (const g of catalog) {
    if (!g.workItemIds.some((id) => selectedIds.has(id))) delete finishes[g.id];
  }
  const computed = computeWorkEstimate(content.priceList, params, selections, finishes, catalog);
  return computed.lines.length > 0 ? computed : undefined;
}

function generateBookingCode(existingIds: Set<string>): string {
  for (let i = 0; i < 20; i++) {
    const num = crypto.randomInt(100000, 999999);
    const code = `RH-${num}`;
    if (!existingIds.has(code)) return code;
  }
  return `RH-${Date.now().toString().slice(-6)}`;
}

// Builds the Express app with all /api routes. Used by the local/AI Studio
// server below and by the Vercel serverless function in api/index.ts.
export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' })); // photo uploads are ~0.3–1 MB after in-browser compression

  // Express 4 does not catch errors thrown by async handlers: a database hiccup would crash the
  // whole process. Route every async handler's failure to the error handler at the end instead.
  type Handler = (req: express.Request, res: express.Response, next: express.NextFunction) => unknown;
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const original = app[method].bind(app) as (...args: unknown[]) => unknown;
    (app as unknown as Record<string, unknown>)[method] = (...args: unknown[]) =>
      original(
        ...args.map((a) =>
          typeof a === 'function' && args.length > 1
            ? ((req, res, next) => {
                try {
                  return Promise.resolve((a as Handler)(req, res, next)).catch(next);
                } catch (err) {
                  return next(err);
                }
              }) as Handler
            : a,
        ),
      );
  }

  // Brute-force protection: 5 wrong passwords from one address → 15 minutes pause.
  const LOGIN_MAX_FAILS = 5;
  const LOGIN_LOCK_SEC = 15 * 60;
  const ipKey = (req: express.Request) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    return crypto.createHash('sha256').update(`rh-login:${ip}`).digest('hex').slice(0, 24);
  };
  const LOCKED_MSG = 'Слишком много неверных попыток. Подождите 15 минут и попробуйте снова.';

  // ------------------------------------------------------------------
  // ADMIN STATUS, FIRST-RUN CLAIM & LOGIN (/api/login)
  // ------------------------------------------------------------------
  app.get('/api/admin-status', async (req, res) => {
    const db = await getDb();
    const envConfigured = Boolean((process.env.ADMIN_PASSWORD || '').trim());
    const needsSetup = !envConfigured && !db.claimedAdminHash;
    const session = extractSession(req, ADMIN_COOKIE, 'admin');
    const tg = await telegramSettings();
    const telegramConfigured = Boolean(tg.token && tg.chatId) || Boolean(
      (process.env.TELEGRAM_BOT_TOKEN || '').trim() && (process.env.TELEGRAM_CHAT_ID || '').trim(),
    );
    const upstashConfigured = Boolean(
      (process.env.KV_REST_API_URL || '').trim() && (process.env.KV_REST_API_TOKEN || '').trim(),
    );
    res.json({
      authenticated: Boolean(session),
      needsSetup,
      envConfigured,
      telegramConfigured,
      upstashConfigured,
    });
  });

  app.post('/api/admin-setup', async (req, res) => {
    const db = await getDb();
    const envPass = (process.env.ADMIN_PASSWORD || '').trim();
    if (envPass || db.claimedAdminHash) {
      res.status(409).json({ error: 'Пароль администратора уже настроен.' });
      return;
    }
    const password = clampStr(req.body?.password, 128);
    if (password.length < 6) {
      res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов.' });
      return;
    }
    db.claimedAdminHash = hashPassword(password);
    await saveDb(db);
    const token = signSessionToken({
      role: 'admin',
      exp: Date.now() + ADMIN_TTL_SEC * 1000,
    });
    setAuthCookie(res, ADMIN_COOKIE, token, ADMIN_TTL_SEC);
    res.json({ ok: true, token });
  });

  app.post('/api/login', async (req, res) => {
    if (req.body?.action === 'logout') {
      clearAuthCookie(res, ADMIN_COOKIE);
      res.json({ ok: true });
      return;
    }
    const password = clampStr(req.body?.password, 128);
    if (!password) {
      await authDelay();
      res.status(401).json({ error: 'Введите пароль администратора.' });
      return;
    }
    const lockKey = `admin:${ipKey(req)}`;
    if ((await failCount(lockKey)) >= LOGIN_MAX_FAILS) {
      res.status(429).json({ error: LOCKED_MSG });
      return;
    }
    const db = await getDb();
    const envPass = (process.env.ADMIN_PASSWORD || '').trim();
    let valid = false;
    if (envPass) {
      valid = timingSafeStringCompare(password, envPass);
    } else if (db.claimedAdminHash) {
      valid = verifyPassword(password, db.claimedAdminHash);
    }
    if (!valid) {
      await authDelay();
      const fails = await recordFail(lockKey, LOGIN_LOCK_SEC);
      if (fails === LOGIN_MAX_FAILS) {
        void sendTelegramNotification('⚠️ READY HOME: 5 неверных паролей подряд при входе в админку. Вход с этого адреса заблокирован на 15 минут.');
      }
      res.status(fails >= LOGIN_MAX_FAILS ? 429 : 401).json({ error: fails >= LOGIN_MAX_FAILS ? LOCKED_MSG : 'Неверный пароль администратора.' });
      return;
    }
    await clearFails(lockKey);
    const token = signSessionToken({
      role: 'admin',
      exp: Date.now() + ADMIN_TTL_SEC * 1000,
    });
    setAuthCookie(res, ADMIN_COOKIE, token, ADMIN_TTL_SEC);
    res.json({ ok: true, token });
  });

  // ------------------------------------------------------------------
  // SITE CONTENT (/api/content)
  // ------------------------------------------------------------------
  app.get('/api/content', async (_req, res) => {
    const db = await getDb();
    res.json(db.content);
  });

  app.put('/api/content', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Требуется авторизация администратора.' });
      return;
    }
    const body = req.body as Partial<SiteContent> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Некорректные данные контента.' });
      return;
    }
    const db = await getDb();
    const cur = db.content;

    const next: SiteContent = {
      tickerText: sanitizeLoc(body.tickerText, cur.tickerText, 240),
      heroSpeedMs:
        typeof body.heroSpeedMs === 'number' && Number.isFinite(body.heroSpeedMs)
          ? Math.max(2500, Math.min(20000, Math.round(body.heroSpeedMs)))
          : cur.heroSpeedMs,
      heroSlides: Array.isArray(body.heroSlides) && body.heroSlides.length > 0
        ? body.heroSlides.slice(0, 8).map((s, idx) => ({
            id: clampStr(s.id, 40) || `slide-${idx + 1}`,
            title: sanitizeLoc(s.title, cur.heroSlides[0].title, 180),
            subtitle: sanitizeLoc(s.subtitle, cur.heroSlides[0].subtitle, 320),
            image: sanitizeUrl(s.image, cur.heroSlides[0].image),
            textAlign: s.textAlign === 'right' ? 'right' : 'left',
          }))
        : cur.heroSlides,
      services: Array.isArray(body.services) && body.services.length > 0
        ? body.services.slice(0, 24).map((srv, idx) => ({
            id: clampStr(srv.id, 40) || `srv-${idx + 1}`,
            category: ['turnkey', 'rough', 'design3d', 'wetrooms', 'engineering'].includes(srv.category)
              ? srv.category
              : 'turnkey',
            name: sanitizeLoc(srv.name, cur.services[0].name, 140),
            description: sanitizeLoc(srv.description, cur.services[0].description, 360),
            pricePerSqm: Math.max(500, Math.min(500000, Math.round(Number(srv.pricePerSqm) || 10000))),
            warrantyYears: Math.max(1, Math.min(15, Math.round(Number(srv.warrantyYears) || 3))),
            durationDays: clampStr(srv.durationDays, 40) || '30–60 дней',
            materials: clampStr(srv.materials, 180) || 'Knauf, Ceresit',
            image: sanitizeUrl(srv.image, cur.services[0].image),
          }))
        : cur.services,
      promos: Array.isArray(body.promos)
        ? body.promos.slice(0, 12).map((p, idx) => ({
            id: clampStr(p.id, 40) || `promo-${idx + 1}`,
            badge: sanitizeLoc(p.badge, { ru: 'Акция', ky: 'Акция', en: 'Offer' }, 50),
            title: sanitizeLoc(p.title, { ru: 'Спецпредложение', ky: 'Сунуш', en: 'Special Offer' }, 140),
            description: sanitizeLoc(p.description, { ru: '', ky: '', en: '' }, 280),
            code: clampStr(p.code, 24).toUpperCase() || 'READY10',
            discountPercent: Math.max(0, Math.min(40, Math.round(Number(p.discountPercent) || 10))),
            expiresAt: clampStr(p.expiresAt, 30) || '31.12.2026',
          }))
        : cur.promos,
      masters: Array.isArray(body.masters)
        ? body.masters.slice(0, 16).map((m, idx) => ({
            id: clampStr(m.id, 40) || `m-${idx + 1}`,
            name: clampStr(m.name, 80) || 'Специалист READY HOME',
            role: sanitizeLoc(m.role, { ru: 'Прораб', ky: 'Прораб', en: 'Engineer' }, 100),
            experienceYears: Math.max(1, Math.min(45, Math.round(Number(m.experienceYears) || 5))),
            specialization: sanitizeLoc(m.specialization, { ru: 'Ремонт под ключ', ky: 'Оңдоо', en: 'Renovation' }, 200),
            projectsCount: Math.max(1, Math.min(2000, Math.round(Number(m.projectsCount) || 50))),
            photo: sanitizeUrl(m.photo, cur.masters[0]?.photo || ''),
          }))
        : cur.masters,
      beforeAfter: Array.isArray(body.beforeAfter)
        ? body.beforeAfter.slice(0, 16).map((b, idx) => ({
            id: clampStr(b.id, 40) || `ba-${idx + 1}`,
            title: sanitizeLoc(b.title, { ru: 'Объект в Бишкеке', ky: 'Бишкек объекти', en: 'Bishkek Project' }, 140),
            location: clampStr(b.location, 100) || 'Бишкек',
            areaSqm: Math.max(15, Math.min(2000, Math.round(Number(b.areaSqm) || 80))),
            durationDays: Math.max(7, Math.min(500, Math.round(Number(b.durationDays) || 60))),
            budgetKgs: Math.max(50000, Math.min(90000000, Math.round(Number(b.budgetKgs) || 1200000))),
            beforeImage: sanitizeUrl(b.beforeImage, cur.beforeAfter[0]?.beforeImage || ''),
            afterImage: sanitizeUrl(b.afterImage, cur.beforeAfter[0]?.afterImage || ''),
            rooms: Number(b.rooms) >= 1 && Number(b.rooms) <= 5 ? Math.round(Number(b.rooms)) : undefined,
          }))
        : cur.beforeAfter,
      instagramPosts: Array.isArray(body.instagramPosts)
        ? body.instagramPosts.slice(0, 12).map((ig, idx) => ({
            id: clampStr(ig.id, 40) || `ig-${idx + 1}`,
            image: sanitizeUrl(ig.image, cur.instagramPosts[0]?.image || ''),
            caption: sanitizeLoc(ig.caption, { ru: '', ky: '', en: '' }, 260),
            date: clampStr(ig.date, 24) || '2026',
            likes: Math.max(0, Math.min(99999, Math.round(Number(ig.likes) || 100))),
            url: sanitizeUrl(ig.url, 'https://instagram.com/readyhome.kg'),
          }))
        : cur.instagramPosts,
      faqs: Array.isArray(body.faqs)
        ? body.faqs.slice(0, 20).map((f, idx) => ({
            id: clampStr(f.id, 40) || `faq-${idx + 1}`,
            question: sanitizeLoc(f.question, { ru: 'Вопрос', ky: 'Суроо', en: 'Question' }, 200),
            answer: sanitizeLoc(f.answer, { ru: 'Ответ', ky: 'Жооп', en: 'Answer' }, 600),
          }))
        : cur.faqs,
      contacts: body.contacts
        ? {
            address: sanitizeLoc(body.contacts.address, cur.contacts.address, 200),
            phone: clampStr(body.contacts.phone, 32) || cur.contacts.phone,
            whatsapp: clampStr(body.contacts.whatsapp, 24).replace(/\D/g, '') || cur.contacts.whatsapp,
            telegram: clampStr(body.contacts.telegram, 64).replace(/^@/, '') || cur.contacts.telegram,
            instagram: clampStr(body.contacts.instagram, 64).replace(/^@/, '') || cur.contacts.instagram,
            workHours: sanitizeLoc(body.contacts.workHours, cur.contacts.workHours, 140),
            twoGisUrl: sanitizeUrl(body.contacts.twoGisUrl, cur.contacts.twoGisUrl),
            yandexMapsUrl: sanitizeUrl(body.contacts.yandexMapsUrl, cur.contacts.yandexMapsUrl),
            googleMapsUrl: sanitizeUrl(body.contacts.googleMapsUrl, cur.contacts.googleMapsUrl || ''),
          }
        : cur.contacts,
      priceList: Array.isArray(body.priceList) && body.priceList.length > 0
        ? sanitizePriceList(body.priceList)
        : cur.priceList,
      finishCatalog: Array.isArray(body.finishCatalog)
        ? sanitizeFinishCatalog(body.finishCatalog, cur.finishCatalog)
        : cur.finishCatalog,
      layouts: Array.isArray(body.layouts) ? sanitizeLayouts(body.layouts) : cur.layouts,
      schedule: body.schedule && typeof body.schedule === 'object' ? sanitizeSchedule(body.schedule, cur.schedule) : cur.schedule,
      referral: body.referral && typeof body.referral === 'object'
        ? {
            enabled: Boolean(body.referral.enabled),
            discountPercent: Math.max(0, Math.min(30, Math.round(Number(body.referral.discountPercent) || 0))),
            bonusKgs: Math.max(0, Math.min(1_000_000, Math.round(Number(body.referral.bonusKgs) || 0))),
          }
        : cur.referral,
      installment: body.installment && typeof body.installment === 'object'
        ? {
            enabled: Boolean(body.installment.enabled),
            months: (Array.isArray(body.installment.months) ? body.installment.months : [])
              .map((m: unknown) => Math.round(Number(m)))
              .filter((m: number) => m >= 1 && m <= 60)
              .slice(0, 6),
            downPaymentPercent: Math.max(0, Math.min(90, Math.round(Number(body.installment.downPaymentPercent) || 0))),
            markupPercent: Math.max(0, Math.min(100, Number(body.installment.markupPercent) || 0)),
            note: clampStr(body.installment.note, 200),
          }
        : cur.installment,
    };

    db.content = next;
    await saveDb(db);
    res.json(next);
  });

  // ------------------------------------------------------------------
  // CLIENT ACCOUNT (/api/account)
  // ------------------------------------------------------------------
  app.get('/api/account', async (req, res) => {
    const session = extractSession(req, CLIENT_COOKIE, 'client');
    if (!session || !session.phone) {
      res.status(401).json({ authenticated: false });
      return;
    }
    const db = await getDb();
    const account = db.clients[session.phone];
    if (!account) {
      res.status(401).json({ authenticated: false });
      return;
    }
    const bookings = db.bookings
      .filter((b) => b.phone === session.phone)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      authenticated: true,
      profile: {
        name: account.name,
        phone: account.phone,
        createdAt: account.createdAt,
        savedPresets: account.savedPresets || [],
        savedEstimates: account.savedEstimates || [],
      },
      bookings,
    });
  });

  app.post('/api/account', async (req, res) => {
    const action = clampStr(req.body?.action, 32);
    const db = await getDb();

    if (action === 'logout') {
      clearAuthCookie(res, CLIENT_COOKIE);
      res.json({ ok: true });
      return;
    }

    if (action === 'register') {
      const name = clampStr(req.body?.name, 80);
      const phone = normalizePhone(req.body?.phone);
      const password = clampStr(req.body?.password, 128);
      const confirmPassword = clampStr(req.body?.confirmPassword, 128);
      const existingBookingCode = clampStr(req.body?.existingBookingCode, 20).toUpperCase();

      if (name.length < 2) {
        res.status(400).json({ error: 'Введите ваше имя (минимум 2 символа).' });
        return;
      }
      if (!phone) {
        res.status(400).json({ error: 'Введите корректный номер телефона (например, +996 555 123 456).' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Пароль должен быть не короче 6 символов.' });
        return;
      }
      if (password !== confirmPassword) {
        res.status(400).json({ error: 'Пароли не совпадают.' });
        return;
      }
      if (db.clients[phone]) {
        res.status(409).json({ error: 'Аккаунт с этим номером уже зарегистрирован. Выполните вход.' });
        return;
      }

      // If bookings already exist for this phone, require one booking code for ownership proof
      const existingBookings = db.bookings.filter((b) => b.phone === phone);
      if (existingBookings.length > 0) {
        const matched = existingBookings.some((b) => b.id.toUpperCase() === existingBookingCode);
        if (!matched) {
          res.status(400).json({
            requireBookingCode: true,
            error: 'На этот номер уже есть заявки. Для подтверждения введите номер одной из них (например, RH-123456).',
          });
          return;
        }
      }

      const now = new Date().toISOString();
      db.clients[phone] = {
        name,
        phone,
        createdAt: now,
        passwordHash: hashPassword(password),
        savedPresets: [],
      };
      await saveDb(db);

      const token = signSessionToken({
        role: 'client',
        phone,
        name,
        exp: Date.now() + CLIENT_TTL_SEC * 1000,
      });
      setAuthCookie(res, CLIENT_COOKIE, token, CLIENT_TTL_SEC);
      res.status(201).json({
        ok: true,
        token,
        profile: { name, phone, createdAt: now, savedPresets: [] },
        bookings: existingBookings,
      });
      return;
    }

    if (action === 'login') {
      const phone = normalizePhone(req.body?.phone);
      const password = clampStr(req.body?.password, 128);
      if (!phone || !password) {
        await authDelay();
        res.status(401).json({ error: 'Введите телефон и пароль.' });
        return;
      }
      const lockKey = `client:${ipKey(req)}`;
      if ((await failCount(lockKey)) >= LOGIN_MAX_FAILS) {
        res.status(429).json({ error: LOCKED_MSG });
        return;
      }
      const account = db.clients[phone];
      if (!account || !verifyPassword(password, account.passwordHash)) {
        await authDelay();
        const fails = await recordFail(lockKey, LOGIN_LOCK_SEC);
        res.status(fails >= LOGIN_MAX_FAILS ? 429 : 401).json({ error: fails >= LOGIN_MAX_FAILS ? LOCKED_MSG : 'Неверный номер телефона или пароль.' });
        return;
      }
      await clearFails(lockKey);
      const token = signSessionToken({
        role: 'client',
        phone: account.phone,
        name: account.name,
        exp: Date.now() + CLIENT_TTL_SEC * 1000,
      });
      setAuthCookie(res, CLIENT_COOKIE, token, CLIENT_TTL_SEC);
      const bookings = db.bookings
        .filter((b) => b.phone === account.phone)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      res.json({
        ok: true,
        token,
        profile: {
          name: account.name,
          phone: account.phone,
          createdAt: account.createdAt,
          savedPresets: account.savedPresets || [],
          savedEstimates: account.savedEstimates || [],
        },
        bookings,
      });
      return;
    }

    if (action === 'accept-stage') {
      const session = extractSession(req, CLIENT_COOKIE, 'client');
      if (!session?.phone) {
        res.status(401).json({ error: 'Войдите в личный кабинет.' });
        return;
      }
      const booking = db.bookings.find((b) => b.id === clampStr(req.body?.bookingId, 24) && b.phone === session.phone);
      const stage = booking?.project?.stages.find((s) => s.id === clampStr(req.body?.stageId, 40));
      if (!booking || !stage) {
        res.status(404).json({ error: 'Этап не найден.' });
        return;
      }
      if (stage.status !== 'ready') {
        res.status(400).json({ error: 'Этап ещё не готов к приёмке.' });
        return;
      }
      const checked = Array.isArray(req.body?.checked) ? (req.body.checked as unknown[]).filter((x): x is string => typeof x === 'string') : [];
      const required = checklistFor(stage.id).map((i) => i.key);
      if (required.some((k) => !checked.includes(k))) {
        res.status(400).json({ error: 'Отметьте все пункты проверки. Если что-то не так — напишите в чат по объекту.' });
        return;
      }
      stage.status = 'accepted';
      stage.acceptedAt = new Date().toISOString();
      const checks = readExtra<Record<string, { checked: string[]; at: string }>>(db, 'check', booking.id) || {};
      checks[stage.id] = { checked: required, at: stage.acceptedAt };
      writeExtra(db, 'check', booking.id, checks);
      await saveDb(db);
      void sendTelegramNotification(`✅ ${booking.clientName} принял(а) этап «${stage.name}» по заявке ${booking.id} (чек-лист: ${required.length} из ${required.length}).`);
      res.json({ ok: true, booking });
      return;
    }

    if (action === 'link-booking') {
      const session = extractSession(req, CLIENT_COOKIE, 'client');
      if (!session || !session.phone) {
        res.status(401).json({ error: 'Требуется вход в личный кабинет.' });
        return;
      }
      const code = clampStr(req.body?.bookingCode, 20).toUpperCase();
      const target = db.bookings.find((b) => b.id.toUpperCase() === code);
      if (!target) {
        res.status(404).json({ error: 'Заявка с таким номером не найдена.' });
        return;
      }
      if (target.phone && target.phone !== session.phone && db.clients[target.phone]) {
        res.status(403).json({ error: 'Эта заявка уже привязана к другому аккаунту.' });
        return;
      }
      target.phone = session.phone;
      await saveDb(db);
      res.json({ ok: true, booking: target });
      return;
    }

    if (action === 'save-preset') {
      const session = extractSession(req, CLIENT_COOKIE, 'client');
      if (!session || !session.phone) {
        res.status(401).json({ error: 'Войдите в кабинет, чтобы сохранить 3D-проект.' });
        return;
      }
      const account = db.clients[session.phone];
      if (!account) {
        res.status(401).json({ error: 'Аккаунт не найден.' });
        return;
      }
      const label = clampStr(req.body?.label, 80) || 'Мой 3D-проект';
      const config = req.body?.config as Visual3DConfig | undefined;
      if (!config || typeof config !== 'object') {
        res.status(400).json({ error: 'Некорректные данные 3D-проекта.' });
        return;
      }
      const preset = {
        id: `pr-${Date.now()}`,
        label,
        createdAt: new Date().toISOString(),
        config,
      };
      account.savedPresets = [preset, ...(account.savedPresets || [])].slice(0, 12);
      await saveDb(db);
      res.json({ ok: true, savedPresets: account.savedPresets });
      return;
    }

    if (action === 'save-estimate' || action === 'delete-estimate') {
      const session = extractSession(req, CLIENT_COOKIE, 'client');
      const account = session?.phone ? db.clients[session.phone] : undefined;
      if (!account) {
        res.status(401).json({ error: 'Войдите в кабинет, чтобы сохранить смету.' });
        return;
      }
      if (action === 'delete-estimate') {
        const id = clampStr(req.body?.id, 40);
        account.savedEstimates = (account.savedEstimates || []).filter((e) => e.id !== id);
      } else {
        const code = clampStr(req.body?.code, 6000);
        if (!/^[A-Za-z0-9_-]{4,6000}$/.test(code)) {
          res.status(400).json({ error: 'Некорректные данные сметы.' });
          return;
        }
        const saved = {
          id: `est-${Date.now()}`,
          label: clampStr(req.body?.label, 100) || 'Моя смета',
          createdAt: new Date().toISOString(),
          code,
          totalKgs: Math.max(0, Math.min(1_000_000_000, Math.round(Number(req.body?.totalKgs) || 0))),
        };
        account.savedEstimates = [saved, ...(account.savedEstimates || [])].slice(0, 12);
      }
      await saveDb(db);
      res.json({ ok: true, savedEstimates: account.savedEstimates });
      return;
    }

    res.status(400).json({ error: 'Неизвестное действие.' });
  });

  // ------------------------------------------------------------------
  // BOOKINGS (/api/bookings)
  // ------------------------------------------------------------------
  app.get('/api/bookings', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const db = await getDb();
    const notes = db.adminNotes || {};
    const reminders = db.reminders || {};
    const sorted = [...db.bookings]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((b) => ({ ...b, adminNote: notes[b.id] || undefined, remindAt: reminders[b.id] || undefined }));
    res.json({ bookings: sorted });
  });

  // ------------------------------------------------------------------
  // QUICK LEAD (/api/leads): name + phone, no account needed
  // ------------------------------------------------------------------
  app.post('/api/photos', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin') || extractSession(req, FOREMAN_COOKIE, 'foreman');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const data = typeof req.body?.data === 'string' ? req.body.data : '';
    const m = data.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) {
      res.status(400).json({ error: 'Нужна картинка JPEG, PNG или WebP.' });
      return;
    }
    const bytes = Buffer.from(m[2], 'base64');
    const magicOk =
      (m[1] === 'jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8) ||
      (m[1] === 'png' && bytes.subarray(1, 4).toString() === 'PNG') ||
      (m[1] === 'webp' && bytes.subarray(8, 12).toString() === 'WEBP');
    if (!magicOk || bytes.length > 1_200_000) {
      res.status(400).json({ error: 'Файл повреждён или слишком большой (до 1,2 МБ после сжатия).' });
      return;
    }
    const id = crypto.randomBytes(16).toString('hex');
    await putPhoto(id, data);
    res.status(201).json({ ok: true, id });
  });

  app.get('/api/photo/:id', async (req, res) => {
    const id = String(req.params.id);
    if (!/^[a-f0-9]{32}$/.test(id)) {
      res.status(404).end();
      return;
    }
    const data = await getPhoto(id);
    const m = data?.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!m) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', m[1]);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(Buffer.from(m[2], 'base64'));
  });

  // ------------------------------------------------------------------
  // AI (Gemini): consultant chat + finishes from a room photo. Off without GEMINI_API_KEY.
  // ------------------------------------------------------------------
  const clientKey = (req: express.Request) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    return crypto.createHash('sha256').update(`rh:${ip}`).digest('hex').slice(0, 24);
  };

  app.get('/api/ai/status', async (_req, res) => {
    res.json({ enabled: await aiEnabled() });
  });

  // Admin pastes the Gemini key here instead of the Vercel dashboard. The key is checked,
  // stored server-side and never sent back (only whether it is set and its last 4 chars).
  app.get('/api/admin/ai-key', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const env = Boolean((process.env.GEMINI_API_KEY || '').trim());
    const stored = await getSecret('gemini_api_key');
    res.json({ fromEnv: env, configured: env || Boolean(stored), last4: stored ? stored.slice(-4) : '' });
  });

  app.post('/api/admin/ai-key', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const key = clampStr(req.body?.key, 200).trim();
    if (!key) {
      await setSecret('gemini_api_key', '');
      resetAiKeyCache();
      res.json({ ok: true, configured: false });
      return;
    }
    if (!/^[A-Za-z0-9._-]{30,}$/.test(key)) {
      res.status(400).json({ error: 'Это не похоже на ключ Gemini. Скопируйте ключ целиком из aistudio.google.com/apikey.' });
      return;
    }
    const problem = await testKey(key);
    if (problem) {
      res.status(400).json({ error: `Gemini не принял ключ: ${problem}` });
      return;
    }
    await setSecret('gemini_api_key', key);
    resetAiKeyCache();
    res.json({ ok: true, configured: true, last4: key.slice(-4) });
  });

  // ------------------------------------------------------------------
  // TELEGRAM SETUP from the admin panel (token stored server-side, never sent back)
  // ------------------------------------------------------------------
  const TG_TOKEN = /^\d{5,12}:[A-Za-z0-9_-]{30,}$/;

  app.post('/api/admin/telegram', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const action = clampStr(req.body?.action, 20);
    if (action === 'status') {
      const s = await telegramSettings();
      res.json({ configured: Boolean(s.token && s.chatId), fromEnv: s.fromEnv, hasToken: Boolean(s.token), chatId: s.chatId });
      return;
    }
    if (action === 'disconnect') {
      await setSecret('telegram_token', '');
      await setSecret('telegram_chat', '');
      res.json({ ok: true });
      return;
    }
    // detect: the owner sends any message to the bot, then we read who wrote to it
    const token = clampStr(req.body?.token, 200).trim() || (await telegramSettings()).token;
    if (!TG_TOKEN.test(token)) {
      res.status(400).json({ error: 'Это не похоже на токен бота. Его выдаёт @BotFather, вид: 123456789:AA…' });
      return;
    }
    try {
      const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json() as Promise<{ ok: boolean; result?: { username?: string } }>);
      if (!me.ok) {
        res.status(400).json({ error: 'Telegram не принял токен. Скопируйте его из @BotFather заново.' });
        return;
      }
      const upd = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=50`).then(
        (r) => r.json() as Promise<{ ok: boolean; result?: Array<{ message?: { chat?: { id: number; first_name?: string; title?: string; username?: string } } }> }>,
      );
      const chats = new Map<string, string>();
      for (const u of upd.result || []) {
        const c = u.message?.chat;
        if (c) chats.set(String(c.id), c.title || c.first_name || c.username || String(c.id));
      }
      if (action === 'detect') {
        res.json({ bot: me.result?.username || '', chats: [...chats].map(([id, name]) => ({ id, name })) });
        return;
      }
      // save
      const chatId = clampStr(req.body?.chatId, 30).trim();
      if (!/^-?\d{3,20}$/.test(chatId)) {
        res.status(400).json({ error: 'Выберите чат: сначала напишите боту любое сообщение и нажмите «Найти чат».' });
        return;
      }
      const test = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: '✅ READY HOME: уведомления о заявках подключены.' }),
      });
      if (!test.ok) {
        res.status(400).json({ error: 'Не удалось отправить в этот чат. Напишите боту /start и попробуйте ещё раз.' });
        return;
      }
      await setSecret('telegram_token', token);
      await setSecret('telegram_chat', chatId);
      res.json({ ok: true, bot: me.result?.username || '' });
    } catch {
      res.status(502).json({ error: 'Нет связи с Telegram. Попробуйте ещё раз.' });
    }
  });

  // ------------------------------------------------------------------
  // CALENDAR FEED (.ics) of measurement visits, for Google Calendar / iPhone.
  // Private link with a secret key; optional ?master=<id> for one foreman.
  // ------------------------------------------------------------------
  const calendarKey = async (create: boolean) => {
    let key = await getSecret('calendar_key');
    if (!key && create) {
      key = crypto.randomBytes(18).toString('hex');
      await setSecret('calendar_key', key);
    }
    return key;
  };

  app.post('/api/admin/calendar', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    if (req.body?.action === 'reset') await setSecret('calendar_key', '');
    res.json({ key: await calendarKey(true) });
  });

  app.get('/api/calendar.ics', async (req, res) => {
    const key = await calendarKey(false);
    if (!key || !timingSafeStringCompare(clampStr(req.query.key, 80), key)) {
      res.status(404).end();
      return;
    }
    const db = await getDb();
    const master = clampStr(req.query.master, 50);
    const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const utc = (date: string, time: string, addMin = 0) => {
      // Bishkek is UTC+6 all year
      const t = Date.parse(`${date}T${time}:00Z`) - 6 * 3600_000 + addMin * 60_000;
      return new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    };
    const now = utc(new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10), '00:00');
    const events = db.bookings
      .filter((b) => b.date && b.time && b.status !== 'cancelled' && (!master || b.masterId === master))
      .map((b) =>
        [
          'BEGIN:VEVENT',
          `UID:${b.id}@readyhome`,
          `DTSTAMP:${now}`,
          `DTSTART:${utc(b.date, b.time)}`,
          `DTEND:${utc(b.date, b.time, 60)}`,
          `SUMMARY:${esc(`Замер ${b.id}: ${b.clientName}`)}`,
          `LOCATION:${esc([b.complexOrDistrict, b.addressDetails].filter(Boolean).join(', '))}`,
          `DESCRIPTION:${esc(`Телефон: ${b.phone}\nОбъект: ${b.areaSqm} м², ${b.roomsCount}\nУслуга: ${b.serviceName}\nСпециалист: ${b.masterName}${b.comment ? `\nКомментарий: ${b.comment}` : ''}`)}`,
          'END:VEVENT',
        ].join('\r\n'),
      );
    const name = master ? db.content.masters.find((m) => m.id === master)?.name || 'Замеры' : 'Все замеры';
    const body = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//READY HOME//Zamery//RU',
      'CALSCALE:GREGORIAN',
      `X-WR-CALNAME:${esc(`READY HOME — ${name}`)}`,
      'X-WR-TIMEZONE:Asia/Bishkek',
      ...events,
      'END:VCALENDAR',
    ].join('\r\n');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(body + '\r\n');
  });

  // ------------------------------------------------------------------
  // FOREMEN: own login per master; see only their projects, no prices.
  // The admin creates/revokes a password per master (hash kept as a server secret).
  // ------------------------------------------------------------------
  app.post('/api/admin/foreman-access', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const db = await getDb();
    const action = clampStr(req.body?.action, 20);
    if (action === 'list') {
      const list = await Promise.all(
        db.content.masters.map(async (m) => ({ masterId: m.id, name: m.name, enabled: Boolean(await getSecret(`foreman:${m.id}`)) })),
      );
      res.json({ list });
      return;
    }
    const masterId = clampStr(req.body?.masterId, 50);
    if (!db.content.masters.some((m) => m.id === masterId)) {
      res.status(404).json({ error: 'Специалист не найден.' });
      return;
    }
    if (action === 'revoke') {
      await setSecret(`foreman:${masterId}`, '');
      res.json({ ok: true });
      return;
    }
    // create: readable one-time password, shown to the admin once
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const password = Array.from(crypto.randomBytes(10), (b) => alphabet[b % alphabet.length]).join('');
    await setSecret(`foreman:${masterId}`, hashPassword(password));
    res.json({ ok: true, password });
  });

  app.post('/api/foreman/login', async (req, res) => {
    if (req.body?.action === 'logout') {
      clearAuthCookie(res, FOREMAN_COOKIE);
      res.json({ ok: true });
      return;
    }
    const lockKey = `foreman:${ipKey(req)}`;
    if ((await failCount(lockKey)) >= LOGIN_MAX_FAILS) {
      res.status(429).json({ error: LOCKED_MSG });
      return;
    }
    const db = await getDb();
    const masterId = clampStr(req.body?.masterId, 50);
    const password = clampStr(req.body?.password, 128);
    const master = db.content.masters.find((m) => m.id === masterId);
    const hash = master ? await getSecret(`foreman:${master.id}`) : '';
    if (!master || !hash || !verifyPassword(password, hash)) {
      await authDelay();
      const fails = await recordFail(lockKey, LOGIN_LOCK_SEC);
      res.status(fails >= LOGIN_MAX_FAILS ? 429 : 401).json({ error: fails >= LOGIN_MAX_FAILS ? LOCKED_MSG : 'Неверный пароль.' });
      return;
    }
    await clearFails(lockKey);
    const token = signSessionToken({ role: 'foreman', masterId: master.id, name: master.name, exp: Date.now() + FOREMAN_TTL_SEC * 1000 });
    setAuthCookie(res, FOREMAN_COOKIE, token, FOREMAN_TTL_SEC);
    res.json({ ok: true, token, name: master.name });
  });

  // What a foreman sees: their bookings without prices, payments or other clients.
  const foremanView = (b: BookingRecord) => ({
    id: b.id,
    clientName: b.clientName,
    phone: b.phone,
    complexOrDistrict: b.complexOrDistrict,
    addressDetails: b.addressDetails,
    areaSqm: b.areaSqm,
    roomsCount: b.roomsCount,
    date: b.date,
    time: b.time,
    status: b.status,
    comment: b.comment,
    materialTier: b.materialTier,
    works: b.workEstimate?.lines.map((l) => ({ id: l.id, stage: l.stage, name: l.name, qty: l.qty, unit: l.unit })) || [],
    finishes: b.workEstimate?.finishes || {},
    stages: (b.project?.stages || []).map((st) => ({ id: st.id, name: st.name, status: st.status, photos: st.photos })),
  });

  app.get('/api/foreman/bookings', async (req, res) => {
    const session = extractSession(req, FOREMAN_COOKIE, 'foreman');
    if (!session?.masterId) {
      res.status(401).json({ error: 'Войдите как прораб.' });
      return;
    }
    // revoked access ends existing sessions too
    if (!(await getSecret(`foreman:${session.masterId}`))) {
      clearAuthCookie(res, FOREMAN_COOKIE);
      res.status(401).json({ error: 'Доступ отключён администратором.' });
      return;
    }
    const db = await getDb();
    const list = db.bookings.filter((b) => b.masterId === session.masterId && b.status !== 'cancelled').map(foremanView);
    res.json({ name: session.name, bookings: list, finishCatalog: db.content.finishCatalog });
  });

  // Foreman may move a stage to "in progress" / "ready for acceptance" and add or remove photos.
  app.patch('/api/foreman/stage', async (req, res) => {
    const session = extractSession(req, FOREMAN_COOKIE, 'foreman');
    if (!session?.masterId || !(await getSecret(`foreman:${session.masterId}`))) {
      res.status(401).json({ error: 'Войдите как прораб.' });
      return;
    }
    const db = await getDb();
    const booking = db.bookings.find((b) => b.id === clampStr(req.body?.bookingId, 24) && b.masterId === session.masterId);
    const stage = booking?.project?.stages.find((st) => st.id === clampStr(req.body?.stageId, 40));
    if (!booking || !stage) {
      res.status(404).json({ error: 'Этап не найден.' });
      return;
    }
    const status = req.body?.status;
    if (status !== undefined) {
      if (!['in_progress', 'ready'].includes(status) || stage.status === 'accepted') {
        res.status(400).json({ error: 'Этот статус может поставить только администратор или клиент.' });
        return;
      }
      stage.status = status;
      if (status === 'ready') {
        void sendTelegramNotification(`📋 ${booking.id}: прораб ${session.name} отметил этап «${stage.name}» готовым — клиент ${booking.clientName} может принять его в кабинете.`);
      }
    }
    const add = Array.isArray(req.body?.addPhotos) ? (req.body.addPhotos as unknown[]) : [];
    for (const id of add.slice(0, 20)) {
      if (typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) && !stage.photos.some((ph) => ph.id === id)) {
        stage.photos.push({ id, at: new Date().toISOString() });
      }
    }
    const remove = typeof req.body?.removePhoto === 'string' ? req.body.removePhoto : '';
    if (remove && stage.photos.some((ph) => ph.id === remove)) {
      stage.photos = stage.photos.filter((ph) => ph.id !== remove);
      void deletePhoto(remove);
    }
    stage.photos = stage.photos.slice(-60);
    await saveDb(db);
    res.json({ ok: true, booking: foremanView(booking) });
  });

  // ------------------------------------------------------------------
  // FINANCE (admin only): expenses per object, profit, brigade payouts.
  // ------------------------------------------------------------------
  const financeReport = (db: DatabaseState): FinanceReport => {
    const brigadePct = readExtra<{ brigadePct?: number }>(db, 'settings', 'finance')?.brigadePct || 0;
    const rows: FinanceRow[] = db.bookings
      .filter((b) => b.status !== 'cancelled' && (b.status !== 'pending' || readExtra(db, 'fin', b.id)))
      .map((b) => {
        const expenses = readExtra<ObjectExpense[]>(db, 'fin', b.id) || [];
        const sum = (k: ExpenseKind) => expenses.filter((e) => e.kind === k).reduce((t, e) => t + e.amountKgs, 0);
        const stages = b.project?.stages || [];
        const contractKgs = stages.length ? stages.reduce((t, st) => t + st.amountKgs, 0) : b.totalPriceKgs;
        const receivedKgs = stages.reduce((t, st) => t + st.paidKgs, 0);
        const acceptedLabourKgs = stages
          .filter((st) => st.status === 'accepted')
          .reduce((t, st) => {
            const lines = b.workEstimate?.lines.filter((l) => l.stage === st.id) || [];
            return t + (lines.length ? lines.reduce((x, l) => x + l.workKgs, 0) : st.amountKgs);
          }, 0);
        const spent = expenses.reduce((t, e) => t + e.amountKgs, 0);
        return {
          bookingId: b.id,
          clientName: b.clientName,
          complexOrDistrict: b.complexOrDistrict,
          status: b.status,
          masterId: b.masterId,
          masterName: b.masterName,
          contractKgs,
          receivedKgs,
          materialsKgs: sum('materials'),
          brigadeKgs: sum('brigade'),
          otherKgs: sum('other'),
          profitKgs: receivedKgs - spent,
          plannedProfitKgs: contractKgs - spent,
          acceptedLabourKgs,
          expenses,
        };
      });
    const payouts: PayoutRow[] = db.content.masters.map((m) => {
      const mine = rows.filter((r) => r.masterId === m.id);
      const acceptedLabourKgs = mine.reduce((t, r) => t + r.acceptedLabourKgs, 0);
      const earnedKgs = Math.round((acceptedLabourKgs * brigadePct) / 100);
      const paidKgs = rows.flatMap((r) => r.expenses).filter((e) => e.kind === 'brigade' && e.masterId === m.id).reduce((t, e) => t + e.amountKgs, 0);
      return { masterId: m.id, name: m.name, acceptedLabourKgs, earnedKgs, paidKgs, dueKgs: earnedKgs - paidKgs };
    });
    return { brigadePct, rows, payouts };
  };

  app.get('/api/admin/finance', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    res.json(financeReport(await getDb()));
  });

  app.post('/api/admin/finance', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const db = await getDb();
    const action = clampStr(req.body?.action, 20);
    if (action === 'settings') {
      const pct = Math.max(0, Math.min(100, Math.round(Number(req.body?.brigadePct) || 0)));
      writeExtra(db, 'settings', 'finance', { brigadePct: pct });
    } else {
      const booking = db.bookings.find((b) => b.id === clampStr(req.body?.bookingId, 24));
      if (!booking) {
        res.status(404).json({ error: 'Заявка не найдена.' });
        return;
      }
      const list = readExtra<ObjectExpense[]>(db, 'fin', booking.id) || [];
      if (action === 'add') {
        const e = req.body?.expense || {};
        const kind: ExpenseKind = ['materials', 'brigade', 'other'].includes(e.kind) ? e.kind : 'other';
        const amountKgs = Math.round(Number(e.amountKgs));
        if (!Number.isFinite(amountKgs) || amountKgs <= 0 || amountKgs > 100_000_000) {
          res.status(400).json({ error: 'Укажите сумму.' });
          return;
        }
        const date = /^\d{4}-\d{2}-\d{2}$/.test(String(e.date)) ? String(e.date) : new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
        const masterId = kind === 'brigade' && db.content.masters.some((m) => m.id === e.masterId) ? String(e.masterId) : kind === 'brigade' ? booking.masterId : undefined;
        list.push({ id: crypto.randomBytes(6).toString('hex'), date, kind, note: clampStr(e.note, 200), amountKgs, ...(masterId ? { masterId } : {}) });
        if (list.length > 500) list.shift();
      } else if (action === 'remove') {
        const id = clampStr(req.body?.expenseId, 20);
        const i = list.findIndex((x) => x.id === id);
        if (i >= 0) list.splice(i, 1);
      } else {
        res.status(400).json({ error: 'Неизвестное действие.' });
        return;
      }
      writeExtra(db, 'fin', booking.id, list.length ? list : undefined);
    }
    await saveDb(db);
    res.json(financeReport(db));
  });

  // ------------------------------------------------------------------
  // PROJECT CHAT: client ↔ studio (admin, the assigned foreman), per booking.
  // ------------------------------------------------------------------
  type ChatMsg = { id: string; at: string; from: 'client' | 'admin' | 'foreman'; name: string; text: string };
  const chatAccess = async (req: express.Request, bookingId: string) => {
    const db = await getDb();
    const booking = db.bookings.find((b) => b.id === bookingId);
    if (!booking) return null;
    if (extractSession(req, ADMIN_COOKIE, 'admin')) return { db, booking, from: 'admin' as const, name: 'READY HOME' };
    const foreman = extractSession(req, FOREMAN_COOKIE, 'foreman');
    if (foreman?.masterId && foreman.masterId === booking.masterId && (await getSecret(`foreman:${foreman.masterId}`))) {
      return { db, booking, from: 'foreman' as const, name: `Прораб ${foreman.name || ''}`.trim() };
    }
    const client = extractSession(req, CLIENT_COOKIE, 'client');
    if (client?.phone && client.phone === booking.phone) return { db, booking, from: 'client' as const, name: booking.clientName };
    return null;
  };

  app.get('/api/chat', async (req, res) => {
    const access = await chatAccess(req, clampStr(req.query.bookingId, 24));
    if (!access) {
      res.status(403).json({ error: 'Нет доступа к этому чату.' });
      return;
    }
    res.json({ messages: readExtra<ChatMsg[]>(access.db, 'chat', access.booking.id) || [] });
  });

  app.post('/api/chat', async (req, res) => {
    const access = await chatAccess(req, clampStr(req.body?.bookingId, 24));
    if (!access) {
      res.status(403).json({ error: 'Нет доступа к этому чату.' });
      return;
    }
    const text = clampStr(req.body?.text, 1000).trim();
    if (!text) {
      res.status(400).json({ error: 'Напишите сообщение.' });
      return;
    }
    if (await hitLimit(`pchat:${access.booking.id}:${access.from}`, 60, 3600)) {
      res.status(429).json({ error: 'Слишком много сообщений. Попробуйте позже.' });
      return;
    }
    const { db, booking } = access;
    const list = readExtra<ChatMsg[]>(db, 'chat', booking.id) || [];
    const msg: ChatMsg = { id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), from: access.from, name: access.name, text };
    list.push(msg);
    writeExtra(db, 'chat', booking.id, list.slice(-300));
    await saveDb(db);
    if (access.from !== 'admin') {
      void sendTelegramNotification(`💬 ${booking.id}, ${access.name}:\n${text.slice(0, 500)}\n\nОтветить: админка → заявка → «Чат».`);
    }
    res.json({ messages: list.slice(-300) });
  });

  // ------------------------------------------------------------------
  // FINISHED APARTMENTS BY SERIES / RESIDENTIAL COMPLEX (public counts only).
  // Only series names from the layout catalog are published — never the free-text
  // address a client typed. Admin can add objects finished before the site.
  // ------------------------------------------------------------------
  const doneBySeries = (db: DatabaseState) => {
    const series = Array.from(new Set([...db.content.layouts, ...TYPICAL_LAYOUTS].map((l) => l.series))).sort((a, b) => b.length - a.length);
    const manual = readExtra<Record<string, number>>(db, 'settings', 'doneBySeries') || {};
    const counts: Record<string, number> = {};
    for (const s of series) if (manual[s] > 0) counts[s] = manual[s];
    for (const b of db.bookings) {
      if (b.status !== 'completed') continue;
      const title = b.workEstimate?.params.layout || '';
      const s = series.find((x) => title === x || title.startsWith(`${x},`));
      if (s) counts[s] = (counts[s] || 0) + 1;
    }
    return { counts, manual, series };
  };

  app.get('/api/done-by-series', async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ counts: doneBySeries(await getDb()).counts });
  });

  app.post('/api/admin/done-by-series', async (req, res) => {
    if (!extractSession(req, ADMIN_COOKIE, 'admin')) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const db = await getDb();
    const { series } = doneBySeries(db);
    if (req.body?.manual && typeof req.body.manual === 'object') {
      const next: Record<string, number> = {};
      for (const s of series) {
        const n = Math.round(Number(req.body.manual[s]));
        if (Number.isFinite(n) && n > 0) next[s] = Math.min(n, 10000);
      }
      writeExtra(db, 'settings', 'doneBySeries', next);
      await saveDb(db);
    }
    res.json(doneBySeries(db));
  });

  app.post('/api/ai/chat', async (req, res) => {
    if (!(await aiEnabled())) {
      res.status(503).json({ error: 'ИИ-консультант пока не подключён.' });
      return;
    }
    if ((await hitLimit(`chat:${clientKey(req)}`, 30, 3600)) || (await hitLimit('chat:all', 1500, 86400))) {
      res.status(429).json({ error: 'Слишком много вопросов подряд. Напишите нам в WhatsApp — ответим лично.' });
      return;
    }
    const raw = Array.isArray(req.body?.messages) ? (req.body.messages as unknown[]) : [];
    const history: ChatMessage[] = raw
      .slice(-10)
      .filter((m): m is { role: unknown; text: unknown } => Boolean(m) && typeof m === 'object')
      .map((m) => ({ role: m.role === 'model' ? ('model' as const) : ('user' as const), text: clampStr(m.text, 800) }))
      .filter((m) => m.text);
    if (!history.length || history[history.length - 1].role !== 'user') {
      res.status(400).json({ error: 'Пустой вопрос.' });
      return;
    }
    try {
      const db = await getDb();
      res.json({ reply: await aiChat(db.content, history) });
    } catch (err) {
      console.error('ai chat failed', err);
      res.status(502).json({ error: 'Консультант временно недоступен. Напишите нам в WhatsApp.' });
    }
  });

  app.post('/api/ai/design', async (req, res) => {
    if (!(await aiEnabled())) {
      res.status(503).json({ error: 'Подбор по фото пока не подключён.' });
      return;
    }
    if ((await hitLimit(`design:${clientKey(req)}`, 6, 3600)) || (await hitLimit('design:all', 200, 86400))) {
      res.status(429).json({ error: 'Лимит подборов на сегодня исчерпан. Попробуйте позже.' });
      return;
    }
    const m = String(req.body?.data || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m || m[2].length > 1_700_000) {
      res.status(400).json({ error: 'Загрузите фото комнаты (JPEG, PNG или WebP).' });
      return;
    }
    try {
      const db = await getDb();
      res.json({ options: await designFromPhoto(db.content, m[1], m[2]) });
    } catch (err) {
      console.error('ai design failed', err);
      res.status(502).json({ error: 'Не удалось подобрать отделку. Попробуйте другое фото.' });
    }
  });

  app.get('/api/slots', async (req, res) => {
    const db = await getDb();
    const days = Math.max(1, Math.min(31, Math.round(Number(req.query.days) || 14)));
    res.json({ days: buildSlots(db.content.schedule, db.bookings, days) });
  });

  app.post('/api/leads', async (req, res) => {
    // Honeypot: real visitors never fill the hidden "website" field.
    if (clampStr(req.body?.website, 100)) {
      res.status(201).json({ ok: true });
      return;
    }
    const name = clampStr(req.body?.name, 80);
    const phone = normalizePhone(req.body?.phone);
    if (name.length < 2 || !phone) {
      res.status(400).json({ error: 'Укажите имя и номер телефона (например, +996 555 123 456).' });
      return;
    }
    const contactMethod = (['call', 'whatsapp', 'telegram'] as const).find((m) => m === req.body?.contactMethod) || 'call';
    const db = await getDb();
    const today = new Date().toISOString().slice(0, 10);
    const sameDay = db.bookings.filter((b) => b.phone === phone && b.createdAt.startsWith(today)).length;
    if (sameDay >= 5) {
      res.status(429).json({ error: 'Заявка с этого номера уже получена. Мы скоро свяжемся с вами.' });
      return;
    }
    const workEstimate = recomputeEstimate(db.content, req.body?.workEstimate);
    const params = workEstimate?.params;
    const id = generateBookingCode(new Set(db.bookings.map((b) => b.id)));
    const record: BookingRecord = {
      id,
      phone,
      clientName: name,
      propertyType: params?.propertyType || 'newbuild',
      complexOrDistrict: clampStr(req.body?.complexOrDistrict, 120) || 'Бишкек',
      addressDetails: '',
      areaSqm: params?.areaSqm || 0,
      roomsCount: params ? `${params.rooms}-комн` : '',
      serviceId: '',
      serviceName: workEstimate ? 'Смета по работам — перезвонить' : 'Быстрая заявка — перезвонить',
      warrantyYears: 3,
      materialTier: params?.tier || 'comfort',
      masterId: '',
      masterName: 'Назначит студия',
      date: '',
      time: '',
      paymentMethod: '',
      needLayoutApproval: false,
      comment: clampStr(req.body?.comment, 500),
      totalPriceKgs: workEstimate?.totalKgs || 0,
      status: 'pending',
      createdAt: new Date().toISOString(),
      workEstimate,
      source: 'quick',
      contactMethod,
      referredBy: (() => {
        const code = clampStr(req.body?.promoCode, 24).toUpperCase();
        if (!db.content.referral.enabled || !/^REF[0-9A-Z]{6}$/.test(code)) return undefined;
        const r = Object.values(db.clients).find((c) => referralCode(c.phone) === code);
        return r && r.phone !== phone ? { phone: r.phone, name: r.name } : undefined;
      })(),
    };
    db.bookings.unshift(record);
    await saveDb(db);
    const how = { call: 'позвонить', whatsapp: 'написать в WhatsApp', telegram: 'написать в Telegram' }[contactMethod];
    void sendTelegramNotification(
      [
        `📞 Быстрая заявка ${id}: ${name} (${phone}) — просит ${how}`,
        record.comment ? `Комментарий: ${record.comment}` : '',
        workEstimate ? formatWorkEstimateText(workEstimate, db.content.finishCatalog) : '',
        workEstimate ? `Сумма: ${workEstimate.totalKgs.toLocaleString('ru-RU')} KGS` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    void incrStat('booking_created');
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/bookings', async (req, res) => {
    const clientSession = extractSession(req, CLIENT_COOKIE, 'client');
    const adminSession = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!clientSession && !adminSession) {
      res.status(401).json({ error: 'Чтобы создать заявку, войдите или зарегистрируйтесь.' });
      return;
    }

    const db = await getDb();
    const phone = clientSession?.phone || normalizePhone(req.body?.phone);
    if (!phone) {
      res.status(400).json({ error: 'Некорректный номер телефона.' });
      return;
    }
    const clientAccount = db.clients[phone];
    const clientName = clampStr(req.body?.clientName, 80) || clientAccount?.name || 'Клиент READY HOME';

    const propertyType: PropertyType = VALID_PROPERTIES.includes(req.body?.propertyType)
      ? req.body.propertyType
      : 'newbuild';
    const materialTier: MaterialTier = VALID_TIERS.includes(req.body?.materialTier)
      ? req.body.materialTier
      : 'comfort';
    const areaSqm = Math.max(15, Math.min(1500, Math.round(Number(req.body?.areaSqm) || 65)));
    const roomsCount = clampStr(req.body?.roomsCount, 30) || '2-комн';
    const complexOrDistrict = clampStr(req.body?.complexOrDistrict, 120) || 'Бишкек';
    const addressDetails = clampStr(req.body?.addressDetails, 160);

    const serviceId = clampStr(req.body?.serviceId, 50);
    const service = db.content.services.find((s) => s.id === serviceId) || db.content.services[0];
    const masterId = clampStr(req.body?.masterId, 50);
    const master = db.content.masters.find((m) => m.id === masterId) || db.content.masters[0];

    const date = clampStr(req.body?.date, 24);
    const time = clampStr(req.body?.time, 16);
    if (!date || !time) {
      res.status(400).json({ error: 'Выберите дату и время выезда замерщика.' });
      return;
    }
    if (!adminSession && !isSlotFree(db.content.schedule, db.bookings, date, time)) {
      res.status(409).json({ error: 'Это время уже занято или недоступно. Выберите другое окно.' });
      return;
    }

    const paymentMethod = clampStr(req.body?.paymentMethod, 60) || 'MBank';
    const needLayoutApproval = Boolean(req.body?.needLayoutApproval);
    const comment = clampStr(req.body?.comment, 500);
    const promoCode = clampStr(req.body?.promoCode, 24).toUpperCase();

    const matchedPromo = promoCode
      ? db.content.promos.find((p) => p.code.toUpperCase() === promoCode)
      : undefined;
    // A friend's personal code (REF…) gives the referral discount when the programme is on.
    const referrer =
      !matchedPromo && db.content.referral.enabled && /^REF[0-9A-Z]{6}$/.test(promoCode)
        ? Object.values(db.clients).find((c) => referralCode(c.phone) === promoCode)
        : undefined;
    const referredBy = referrer && referrer.phone !== phone ? { phone: referrer.phone, name: referrer.name } : undefined;
    const discountPercent = matchedPromo?.discountPercent || (referredBy ? db.content.referral.discountPercent : 0);

    const estimate = calculateRenovationEstimate(
      service.pricePerSqm,
      areaSqm,
      propertyType,
      materialTier,
      discountPercent,
    );

    let visual3D: Visual3DConfig | undefined;
    if (req.body?.visual3D && typeof req.body.visual3D === 'object') {
      const v = req.body.visual3D as Partial<Visual3DConfig>;
      if (v.roomType && v.wallFinish && v.floorFinish && v.ceilingType) {
        visual3D = {
          roomType: v.roomType,
          stylePreset: v.stylePreset || 'minimal',
          wallFinish: v.wallFinish,
          floorFinish: v.floorFinish,
          ceilingType: v.ceilingType,
          accentTone: v.accentTone || 'graphite',
          lightingMode: v.lightingMode === 'evening' ? 'evening' : 'day',
          renovationStage: 'after',
          areaSqm: Math.max(12, Math.min(500, Math.round(Number(v.areaSqm) || areaSqm))),
          tier: VALID_TIERS.includes(v.tier as MaterialTier) ? (v.tier as MaterialTier) : materialTier,
          estimatedPriceKgs: Math.max(0, Math.round(Number(v.estimatedPriceKgs) || estimate.totalKgs)),
        };
      }
    }

    const workEstimate = recomputeEstimate(db.content, req.body?.workEstimate);

    const existingIds = new Set(db.bookings.map((b) => b.id));
    const id = generateBookingCode(existingIds);

    const record: BookingRecord = {
      id,
      phone,
      clientName,
      propertyType,
      complexOrDistrict,
      addressDetails,
      areaSqm,
      roomsCount,
      serviceId: service.id,
      serviceName: service.name.ru,
      warrantyYears: service.warrantyYears,
      materialTier,
      masterId: master?.id || '',
      masterName: master?.name || 'Назначит студия',
      date,
      time,
      paymentMethod,
      needLayoutApproval,
      promoCode: matchedPromo ? matchedPromo.code : referredBy ? promoCode : undefined,
      referredBy,
      comment,
      totalPriceKgs: workEstimate
        ? Math.round((workEstimate.totalKgs * (100 - discountPercent)) / 100)
        : visual3D
          ? Math.max(estimate.totalKgs, visual3D.estimatedPriceKgs)
          : estimate.totalKgs,
      status: 'pending',
      createdAt: new Date().toISOString(),
      visual3D,
      workEstimate,
    };

    db.bookings.unshift(record);
    await saveDb(db);

    const tgMessage = [
      `🏗 Новая заявка READY HOME: ${record.id}`,
      `Клиент: ${record.clientName} (${record.phone})`,
      `Объект: ${record.complexOrDistrict}${record.addressDetails ? ', ' + record.addressDetails : ''} (${record.areaSqm} м², ${record.roomsCount})`,
      `Услуга: ${record.serviceName} [${record.materialTier}]`,
      `Специалист: ${record.masterName}`,
      `Дата замера: ${record.date} в ${record.time}`,
      `Оплата: ${record.paymentMethod}`,
      record.visual3D ? `3D-проект: ${record.visual3D.roomType} / ${record.visual3D.stylePreset}` : '',
      record.workEstimate ? formatWorkEstimateText(record.workEstimate, db.content.finishCatalog) : '',
      `Оценка: ${record.totalPriceKgs.toLocaleString('ru-RU')} KGS`,
    ]
      .filter(Boolean)
      .join('\n');

    void sendTelegramNotification(tgMessage);
    void incrStat('booking_created');

    res.status(201).json({ ok: true, booking: record });
  });

  app.patch('/api/bookings', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    // Any of: status, foreman (masterId), internal note.
    const id = clampStr(req.body?.id, 24);
    const status = req.body?.status as BookingStatus | undefined;
    if (!id || (status !== undefined && !VALID_STATUSES.includes(status))) {
      res.status(400).json({ error: 'Некорректный ID или статус заявки.' });
      return;
    }
    const db = await getDb();
    const target = db.bookings.find((b) => b.id === id);
    if (!target) {
      res.status(404).json({ error: 'Заявка не найдена.' });
      return;
    }
    if (status && status !== target.status && status === 'completed') writeExtra(db, 'done', target.id, new Date().toISOString());
    if (status) target.status = status;
    if (typeof req.body?.masterId === 'string') {
      const master = db.content.masters.find((m) => m.id === req.body.masterId);
      if (master) {
        target.masterId = master.id;
        target.masterName = master.name;
      }
    }
    if (req.body?.project !== undefined) {
      const before = new Set((target.project?.stages || []).flatMap((s) => s.photos.map((p) => p.id)));
      target.project = sanitizeProject(req.body.project, target.project);
      const after = new Set((target.project?.stages || []).flatMap((s) => s.photos.map((p) => p.id)));
      for (const id of before) if (!after.has(id)) void deletePhoto(id);
      const ready = target.project?.stages.filter((s) => s.status === 'ready') || [];
      if (ready.length) {
        void sendTelegramNotification(`📋 ${target.id}: этап «${ready[0].name}» отмечен готовым — ждём приёмки клиентом ${target.clientName}.`);
      }
    }
    if (typeof req.body?.remindAt === 'string') {
      db.reminders = db.reminders || {};
      const at = req.body.remindAt.trim();
      if (at && !Number.isNaN(Date.parse(at))) db.reminders[id] = new Date(at).toISOString();
      else delete db.reminders[id];
    }
    if (typeof req.body?.note === 'string') {
      db.adminNotes = db.adminNotes || {};
      const note = clampStr(req.body.note, 2000);
      if (note) db.adminNotes[id] = note;
      else delete db.adminNotes[id];
    }
    await saveDb(db);
    res.json({ ok: true, booking: { ...target, adminNote: db.adminNotes?.[id] || undefined, remindAt: db.reminders?.[id] || undefined } });
  });

  // ------------------------------------------------------------------
  // REVIEWS (/api/reviews)
  // ------------------------------------------------------------------
  // ------------------------------------------------------------------
  // BACKUPS: daily copy by Vercel Cron (kept 30 days) + admin download
  // ------------------------------------------------------------------
  app.get('/api/cron/backup', async (req, res) => {
    const secret = (process.env.CRON_SECRET || '').trim();
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const key = await storeDailyBackup();
    // Objects with a stage in progress but no photo today → one Telegram note to the studio.
    const db = await getDb();
    const today = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
    const bishkekDay = (iso: string) => new Date(Date.parse(iso) + 6 * 3600_000).toISOString().slice(0, 10);
    const silent = db.bookings
      .filter((b) => b.status === 'in_progress' || b.status === 'handover')
      .filter((b) => {
        const active = b.project?.stages.filter((st) => st.status === 'in_progress') || [];
        return active.length > 0 && !active.some((st) => st.photos.some((ph) => bishkekDay(ph.at) === today));
      })
      .map((b) => `• ${b.masterName} — ${b.id}, ${b.complexOrDistrict}`);
    if (silent.length) {
      await sendTelegramNotification(`📷 Сегодня нет фотоотчёта по объектам в работе:\n${silent.join('\n')}\n\nПрораб загружает фото на https://${req.headers.host || 'ready-home-ten.vercel.app'}/prorab`);
    }
    res.json({ ok: true, key, silent: silent.length });
  });

  // 08:00 Bishkek: today's measurements and who to call back, to Telegram.
  app.get('/api/cron/digest', async (req, res) => {
    const secret = (process.env.CRON_SECRET || '').trim();
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const db = await getDb();
    const today = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
    const endOfToday = Date.parse(`${today}T23:59:59Z`) - 6 * 3600_000;
    const visits = db.bookings
      .filter((b) => b.date === today && b.status !== 'cancelled')
      .sort((a, b) => a.time.localeCompare(b.time))
      .map((b) => `• ${b.time} — ${b.clientName}, ${b.phone}, ${b.complexOrDistrict} (${b.masterName})`);
    const calls = Object.entries(db.reminders || {})
      .filter(([, at]) => Date.parse(at) <= endOfToday)
      .map(([id, at]) => {
        const b = db.bookings.find((x) => x.id === id);
        const t = new Date(Date.parse(at) + 6 * 3600_000).toISOString().slice(11, 16);
        const late = Date.parse(at) < Date.parse(`${today}T00:00:00Z`) - 6 * 3600_000 ? ' (просрочено)' : '';
        return b ? `• ${t}${late} — ${b.clientName}, ${b.phone} (${id})` : '';
      })
      .filter(Boolean);
    const fresh = db.bookings.filter((b) => b.status === 'pending' && b.source === 'quick').length;
    // Two days after handover: remind to ask for a review (once).
    const askReview = db.bookings
      .filter((b) => {
        const done = readExtra<string>(db, 'done', b.id);
        return b.status === 'completed' && done && Date.now() - Date.parse(done) > 2 * 86400_000 && !readExtra(db, 'reviewAsked', b.id);
      })
      .slice(0, 10);
    for (const b of askReview) writeExtra(db, 'reviewAsked', b.id, true);
    if (askReview.length) await saveDb(db);
    if (visits.length || calls.length || fresh || askReview.length) {
      await sendTelegramNotification(
        [
          `☀️ READY HOME, ${today}`,
          visits.length ? `Замеры сегодня:\n${visits.join('\n')}` : 'Замеров сегодня нет.',
          calls.length ? `Перезвонить:\n${calls.join('\n')}` : '',
          fresh ? `Новых заявок «перезвонить» в работе: ${fresh}` : '',
          askReview.length
            ? `Попросите отзыв (объект сдан 2+ дня назад) — админка → заявка → «Написать» → «Попросить отзыв»:\n${askReview.map((b) => `• ${b.clientName}, ${b.phone} (${b.id})`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    }
    res.json({ ok: true, visits: visits.length, calls: calls.length });
  });

  app.get('/api/backup', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const day = clampStr(req.query.day, 10);
    if (req.query.list === '1') {
      res.json({ days: await listBackups() });
      return;
    }
    const body = day ? await readBackup(day) : JSON.stringify(await exportBackup());
    if (!body) {
      res.status(404).json({ error: 'Копия не найдена.' });
      return;
    }
    const name = `readyhome-backup-${day || new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(body);
  });

  // Anonymous funnel counters (see server/storage.ts).
  app.post('/api/track', async (req, res) => {
    const e = clampStr(req.body?.e, 30) as StatEvent;
    // booking_created / review_sent are counted by the server itself.
    if (STAT_EVENTS.includes(e) && e !== 'booking_created' && e !== 'review_sent') await incrStat(e);
    res.status(204).end();
  });

  app.get('/api/stats', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const days = Math.max(1, Math.min(90, Math.round(Number(req.query.days) || 30)));
    res.json({ days: await getStats(days) });
  });

  app.get('/api/reviews', async (req, res) => {
    const db = await getDb();
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    // Admins see the moderation queue; visitors only approved reviews.
    res.json({ reviews: admin && req.query.all === '1' ? db.reviews : db.reviews.filter((r) => r.status !== 'pending') });
  });

  app.post('/api/reviews', async (req, res) => {
    const author = clampStr(req.body?.author, 80);
    const projectInfo = clampStr(req.body?.projectInfo, 120) || 'Ремонт в Бишкеке';
    const text = clampStr(req.body?.text, 600);
    const rating = Math.max(1, Math.min(5, Math.round(Number(req.body?.rating) || 5)));

    if (author.length < 2 || text.length < 10) {
      res.status(400).json({ error: 'Укажите имя (от 2 символов) и отзыв (от 10 символов).' });
      return;
    }

    const db = await getDb();
    // New reviews wait for the admin's approval before they appear on the site.
    const review: ReviewItem = {
      id: `rev-${Date.now()}`,
      author,
      projectInfo,
      rating,
      text,
      createdAt: new Date().toISOString().slice(0, 10),
      status: 'pending',
    };
    const pending = db.reviews.filter((r) => r.status === 'pending');
    const approved = db.reviews.filter((r) => r.status !== 'pending');
    // Cap the moderation queue so spam cannot push real reviews out.
    db.reviews = [review, ...pending].slice(0, 50).concat(approved.slice(0, 80));
    await saveDb(db);
    void sendTelegramNotification(
      `💬 Новый отзыв на модерации от ${author} (${rating}★): ${text.slice(0, 200)}\nОдобрите его в админке → Отзывы.`,
    );
    void incrStat('review_sent');
    res.status(201).json({ ok: true, pending: true });
  });

  app.patch('/api/reviews', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const id = clampStr(req.body?.id, 60);
    const db = await getDb();
    const target = db.reviews.find((r) => r.id === id);
    if (!target) {
      res.status(404).json({ error: 'Отзыв не найден.' });
      return;
    }
    target.status = 'approved';
    await saveDb(db);
    res.json({ ok: true, review: target });
  });

  app.delete('/api/reviews', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const id = clampStr(req.query?.id || req.body?.id, 60);
    const db = await getDb();
    db.reviews = db.reviews.filter((r) => r.id !== id);
    await saveDb(db);
    res.json({ ok: true });
  });

  app.post('/api/telegram-test', async (req, res) => {
    const admin = extractSession(req, ADMIN_COOKIE, 'admin');
    if (!admin) {
      res.status(401).json({ error: 'Доступ только для администратора.' });
      return;
    }
    const result = await sendTelegramNotification('✅ Тестовое уведомление READY HOME (Бишкек) работает корректно.');
    res.json(result);
  });

  // Last resort: a clear JSON error instead of a crash or an HTML stack trace.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('request failed', err);
    if (res.headersSent) return;
    res.status(503).json({ error: 'Сервис временно недоступен. Попробуйте через минуту.' });
  });

  return app;
}

async function startServer() {
  const app = createApp();

  // ------------------------------------------------------------------
  // VITE MIDDLEWARE (DEV) OR STATIC DIST (PROD)
  // ------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`READY HOME server running on http://0.0.0.0:${port}`);
  });
}

// On Vercel the app runs as a serverless function (api/index.ts), not a long-lived server.
if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start READY HOME server:', err);
    process.exit(1);
  });
}
