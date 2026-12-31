import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import type { Db } from './db.js';
import { hashPassword, signToken, verifyPassword, verifyToken, type TokenPayload } from './auth.js';
import {
  addDays, addMonthsClamped, attendanceStreaks, bmi, bookingWindowCheck, buildCsv,
  capacityDecision, checkInDecision, churnRisk, diffDays, installmentSchedule, installmentStatus,
  isDate, isValidPhone, isValidSlug, memberCode, membershipStatus, moneyAr, nextWaitlist,
  normalizeArabic, normalizePhone, occupancyPct, planFreeze, planUnfreeze, priceMembership,
  revenueSummary, searchKey, todayISO, trainerCommission, weightTrend, STATUS_AR,
  type MembershipStatus,
} from './domain.js';

type Row = Record<string, unknown>;
const num = (v: unknown, d = 0): number => (Number.isFinite(Number(v)) ? Number(v) : d);
const int = (v: unknown, d = 0): number => Math.trunc(num(v, d));
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v.trim() : d);

declare global { namespace Express { interface Request { auth?: TokenPayload } } }

export function createApp(db: Db) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const one = (sql: string, ...p: unknown[]): Row | undefined =>
    db.prepare(sql).get(...(p as never[])) as Row | undefined;
  const all = (sql: string, ...p: unknown[]): Row[] =>
    db.prepare(sql).all(...(p as never[])) as Row[];
  const run = (sql: string, ...p: unknown[]) => db.prepare(sql).run(...(p as never[]));

  // Notification channel abstraction: log-only by default. A WhatsApp Business /
  // SMS provider can implement this same shape later; Nadi never claims a
  // message was sent when it was only logged.
  const notify = (gymId: number, template: string, recipient: string, body: string) =>
    run('INSERT INTO notifications (gym_id, channel, recipient, template, body, status) VALUES (?,?,?,?,?,?)',
      gymId, 'log', recipient, template, body, 'logged');
  const audit = (gymId: number, userId: number | null, action: string, entity = '', entityId: number | null = null, detail = '') =>
    run('INSERT INTO audit_log (gym_id, user_id, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?)',
      gymId, userId, action, entity, entityId, detail);

  const gymOf = (gymId: number): Row => one('SELECT * FROM gyms WHERE id=?', gymId) ?? {};
  const pubGym = (g: Row) => ({
    id: g.id, name: g.name, slug: g.slug, city: g.city, currency: g.currency,
    graceDays: g.grace_days, maxFreezeDays: g.max_freeze_days, minFreezeDays: g.min_freeze_days,
    bookingOpenDays: g.booking_open_days, bookingCloseHours: g.booking_close_hours,
    familyDiscountPct: g.family_discount_pct,
  });

  function decorateMembership(m: Row, graceDays: number, today = todayISO()): Row {
    const status = membershipStatus(
      { startDate: String(m.start_date), endDate: String(m.end_date), frozenFrom: m.frozen_from as string, frozenUntil: m.frozen_until as string },
      today, graceDays);
    const inst = all('SELECT * FROM installments WHERE gym_id=? AND membership_id=? ORDER BY seq', m.gym_id, m.id)
      .map((i): Row => ({ ...i, status: installmentStatus(num(i.amount_minor), num(i.paid_minor), String(i.due_date), today) }));
    const paidMinor = inst.reduce((s, i) => s + num(i.paid_minor), 0);
    const overdueMinor = inst.filter((i) => i.status === 'overdue')
      .reduce((s, i) => s + Math.max(0, num(i.amount_minor) - num(i.paid_minor)), 0);
    return {
      ...m, status, statusAr: STATUS_AR[status], installments: inst, paidMinor,
      balanceMinor: Math.max(0, num(m.total_minor) - paidMinor), overdueMinor,
      daysLeft: diffDays(today, String(m.end_date)),
    };
  }
  const latestMembership = (gymId: number, memberId: number): Row | undefined =>
    one('SELECT * FROM memberships WHERE gym_id=? AND member_id=? ORDER BY end_date DESC, id DESC LIMIT 1', gymId, memberId);
  function decorateMember(gym: Row, m: Row): Row {
    const latest = latestMembership(num(gym.id), num(m.id));
    const dec = latest ? decorateMembership(latest, num(gym.grace_days)) : null;
    const checkins = all('SELECT checked_at FROM checkins WHERE gym_id=? AND member_id=? ORDER BY checked_at', gym.id, m.id)
      .map((c) => String(c.checked_at).slice(0, 10));
    const streaks = attendanceStreaks(checkins, todayISO());
    const status = (dec?.status as MembershipStatus) ?? 'expired';
    const churn = churnRisk({
      daysAbsent: streaks.lastVisit ? diffDays(streaks.lastVisit, todayISO()) : null,
      daysToExpiry: dec ? num(dec.daysLeft) : -999,
      overdueMinor: dec ? num(dec.overdueMinor) : 0, status,
    });
    return { ...m, membership: dec, streaks, churn };
  }

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const payload = token ? verifyToken(token) : null;
    if (!payload) return res.status(401).json({ error: 'يلزم تسجيل الدخول' });
    req.auth = payload; next();
  };
  const gid = (req: Request): number => req.auth!.gymId;

  app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'nadi', version: '0.1.0' }));

  // ---------- Auth ----------
  app.post('/api/auth/register', (req, res) => {
    const gymName = str(req.body?.gymName); const slug = str(req.body?.slug).toLowerCase();
    const name = str(req.body?.name); const email = str(req.body?.email).toLowerCase();
    const password = str(req.body?.password);
    if (!gymName || !name || !email.includes('@')) return res.status(400).json({ error: 'أدخل اسم النادي والاسم والبريد الإلكتروني' });
    if (!isValidSlug(slug)) return res.status(400).json({ error: 'رابط النادي: أحرف إنجليزية صغيرة وأرقام وشرطات' });
    if (password.length < 8) return res.status(400).json({ error: 'كلمة المرور 8 أحرف على الأقل' });
    if (one('SELECT id FROM gyms WHERE slug=?', slug)) return res.status(409).json({ error: 'رابط النادي مستخدم من قبل' });
    if (one('SELECT id FROM users WHERE email=?', email)) return res.status(409).json({ error: 'البريد الإلكتروني مسجل من قبل' });
    const g = run('INSERT INTO gyms (name, slug, city, currency) VALUES (?,?,?,?)',
      gymName, slug, str(req.body?.city), str(req.body?.currency, 'ILS') || 'ILS');
    const gymId = num(g.lastInsertRowid);
    const u = run('INSERT INTO users (gym_id, name, email, password_hash) VALUES (?,?,?,?)',
      gymId, name, email, hashPassword(password));
    const userId = num(u.lastInsertRowid);
    audit(gymId, userId, 'gym.register', 'gym', gymId, gymName);
    res.status(201).json({
      token: signToken({ sub: userId, gymId, email, role: 'owner' }),
      user: { id: userId, name, email, role: 'owner' }, gym: pubGym(gymOf(gymId)),
    });
  });
  app.post('/api/auth/login', (req, res) => {
    const email = str(req.body?.email).toLowerCase(); const password = str(req.body?.password);
    const user = one('SELECT * FROM users WHERE email=?', email);
    if (!user || !verifyPassword(password, String(user.password_hash)))
      return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
    res.json({
      token: signToken({ sub: num(user.id), gymId: num(user.gym_id), email, role: String(user.role) }),
      user: { id: user.id, name: user.name, email, role: user.role },
      gym: pubGym(gymOf(num(user.gym_id))),
    });
  });
  app.post('/api/auth/logout', requireAuth, (_req, res) => res.json({ ok: true }));
  app.get('/api/me', requireAuth, (req, res) => {
    const user = one('SELECT id, name, email, role FROM users WHERE id=? AND gym_id=?', req.auth!.sub, gid(req));
    if (!user) return res.status(401).json({ error: 'يلزم تسجيل الدخول' });
    res.json({ user, gym: pubGym(gymOf(gid(req))) });
  });

  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/portal/') || req.path === '/health') return next();
    return requireAuth(req, res, next);
  });

  // ---------- Gym settings ----------
  app.get('/api/gym', (req, res) => res.json({ gym: pubGym(gymOf(gid(req))) }));
  app.patch('/api/gym', (req, res) => {
    const b = req.body ?? {}; const g = gymOf(gid(req));
    const slug = str(b.slug, String(g.slug)).toLowerCase();
    if (!isValidSlug(slug)) return res.status(400).json({ error: 'رابط النادي غير صالح' });
    const clash = one('SELECT id FROM gyms WHERE slug=? AND id<>?', slug, gid(req));
    if (clash) return res.status(409).json({ error: 'رابط النادي مستخدم من قبل' });
    run(`UPDATE gyms SET name=?, slug=?, city=?, currency=?, grace_days=?, max_freeze_days=?,
      min_freeze_days=?, booking_open_days=?, booking_close_hours=?, family_discount_pct=? WHERE id=?`,
      str(b.name, String(g.name)), slug, str(b.city, String(g.city)), str(b.currency, String(g.currency)),
      Math.max(0, int(b.graceDays, num(g.grace_days))), Math.max(0, int(b.maxFreezeDays, num(g.max_freeze_days))),
      Math.max(1, int(b.minFreezeDays, num(g.min_freeze_days))), Math.max(1, int(b.bookingOpenDays, num(g.booking_open_days))),
      Math.max(0, int(b.bookingCloseHours, num(g.booking_close_hours))),
      Math.min(90, Math.max(0, int(b.familyDiscountPct, num(g.family_discount_pct)))), gid(req));
    audit(gid(req), req.auth!.sub, 'gym.update', 'gym', gid(req));
    res.json({ gym: pubGym(gymOf(gid(req))) });
  });

  // ---------- Plans ----------
  app.get('/api/plans', (req, res) => {
    const q = normalizeArabic(str(req.query.q));
    const rows = all('SELECT * FROM plans WHERE gym_id=? ORDER BY duration_months, price_minor', gid(req));
    res.json({ plans: q ? rows.filter((r) => String(r.search_key).includes(q)) : rows });
  });
  app.post('/api/plans', (req, res) => {
    const b = req.body ?? {}; const name = str(b.name);
    if (!name) return res.status(400).json({ error: 'اسم الباقة مطلوب' });
    const r = run(`INSERT INTO plans (gym_id, name, duration_months, price_minor, joining_fee_minor, description, active, search_key)
      VALUES (?,?,?,?,?,?,?,?)`, gid(req), name, Math.max(1, int(b.durationMonths, 1)),
      Math.max(0, int(b.priceMinor)), Math.max(0, int(b.joiningFeeMinor)), str(b.description),
      b.active === false ? 0 : 1, searchKey(name, str(b.description)));
    audit(gid(req), req.auth!.sub, 'plan.create', 'plan', num(r.lastInsertRowid), name);
    res.status(201).json({ plan: one('SELECT * FROM plans WHERE gym_id=? AND id=?', gid(req), r.lastInsertRowid) });
  });
  app.patch('/api/plans/:id', (req, res) => {
    const plan = one('SELECT * FROM plans WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!plan) return res.status(404).json({ error: 'الباقة غير موجودة' });
    const b = req.body ?? {};
    run(`UPDATE plans SET name=?, duration_months=?, price_minor=?, joining_fee_minor=?, description=?, active=?, search_key=?
      WHERE gym_id=? AND id=?`, str(b.name, String(plan.name)), Math.max(1, int(b.durationMonths, num(plan.duration_months))),
      Math.max(0, int(b.priceMinor, num(plan.price_minor))), Math.max(0, int(b.joiningFeeMinor, num(plan.joining_fee_minor))),
      str(b.description, String(plan.description)), b.active === undefined ? plan.active : b.active ? 1 : 0,
      searchKey(str(b.name, String(plan.name))), gid(req), plan.id);
    res.json({ plan: one('SELECT * FROM plans WHERE gym_id=? AND id=?', gid(req), plan.id) });
  });
  app.delete('/api/plans/:id', (req, res) => {
    const r = run('UPDATE plans SET active=0 WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!num(r.changes)) return res.status(404).json({ error: 'الباقة غير موجودة' });
    res.json({ ok: true });
  });

  // ---------- Members ----------
  app.get('/api/members', (req, res) => {
    const gym = gymOf(gid(req)); const q = normalizeArabic(str(req.query.q));
    const statusFilter = str(req.query.status);
    let rows = all('SELECT * FROM members WHERE gym_id=? ORDER BY name', gid(req))
      .map((m) => decorateMember(gym, m));
    if (q) rows = rows.filter((m) => String(m.search_key).includes(q) || normalizeArabic(String(m.code)).includes(q));
    if (statusFilter) rows = rows.filter((m) => (m.membership as Row | null)?.status === statusFilter);
    res.json({ members: rows });
  });
  app.post('/api/members', (req, res) => {
    const b = req.body ?? {}; const name = str(b.name); const phoneRaw = str(b.phone);
    if (!name) return res.status(400).json({ error: 'اسم العضو مطلوب' });
    if (!isValidPhone(phoneRaw)) return res.status(400).json({ error: 'رقم الهاتف غير صالح' });
    const phone = normalizePhone(phoneRaw);
    if (one('SELECT id FROM members WHERE gym_id=? AND phone=?', gid(req), phone))
      return res.status(409).json({ error: 'يوجد عضو بهذا الرقم أصلًا' });
    let code = memberCode(Date.now() % 100000000 + Math.floor(Math.random() * 997));
    while (one('SELECT id FROM members WHERE gym_id=? AND code=?', gid(req), code))
      code = memberCode(Math.floor(Math.random() * 100000000));
    const r = run(`INSERT INTO members (gym_id, name, phone, code, email, gender, birth_date, height_cm, family_id, notes, search_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, gid(req), name, phone, code, str(b.email), str(b.gender),
      isDate(b.birthDate) ? b.birthDate : null, b.heightCm ? num(b.heightCm) : null,
      str(b.familyId), str(b.notes), searchKey(name, phone, code));
    audit(gid(req), req.auth!.sub, 'member.create', 'member', num(r.lastInsertRowid), name);
    res.status(201).json({ member: decorateMember(gymOf(gid(req)), one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), r.lastInsertRowid)!) });
  });
  app.get('/api/members/:id', (req, res) => {
    const gym = gymOf(gid(req));
    const m = one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!m) return res.status(404).json({ error: 'العضو غير موجود' });
    const memberships = all('SELECT * FROM memberships WHERE gym_id=? AND member_id=? ORDER BY start_date DESC', gid(req), m.id)
      .map((x) => decorateMembership(x, num(gym.grace_days)));
    const payments = all('SELECT * FROM payments WHERE gym_id=? AND member_id=? ORDER BY paid_at DESC', gid(req), m.id);
    const checkins = all('SELECT * FROM checkins WHERE gym_id=? AND member_id=? ORDER BY checked_at DESC LIMIT 60', gid(req), m.id);
    const metrics = all('SELECT * FROM metrics WHERE gym_id=? AND member_id=? ORDER BY measured_on', gid(req), m.id)
      .map((x): Row => ({ ...x, bmi: bmi(num(x.weight_kg), num(x.height_cm ?? m.height_cm)) }));
    const bookings = all(`SELECT b.*, s.name AS session_name, s.date, s.start_time FROM bookings b
      JOIN class_sessions s ON s.id=b.session_id AND s.gym_id=b.gym_id
      WHERE b.gym_id=? AND b.member_id=? ORDER BY s.date DESC LIMIT 40`, gid(req), m.id);
    res.json({
      member: decorateMember(gym, m), memberships, payments, checkins, metrics, bookings,
      trend: weightTrend(metrics.map((x) => ({ date: String(x.measured_on), weightKg: num(x.weight_kg) }))),
    });
  });
  app.patch('/api/members/:id', (req, res) => {
    const m = one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!m) return res.status(404).json({ error: 'العضو غير موجود' });
    const b = req.body ?? {};
    const phone = b.phone ? normalizePhone(str(b.phone)) : String(m.phone);
    if (!isValidPhone(phone)) return res.status(400).json({ error: 'رقم الهاتف غير صالح' });
    const clash = one('SELECT id FROM members WHERE gym_id=? AND phone=? AND id<>?', gid(req), phone, m.id);
    if (clash) return res.status(409).json({ error: 'يوجد عضو بهذا الرقم أصلًا' });
    const name = str(b.name, String(m.name));
    run(`UPDATE members SET name=?, phone=?, email=?, gender=?, birth_date=?, height_cm=?, family_id=?, notes=?, search_key=?
      WHERE gym_id=? AND id=?`, name, phone, str(b.email, String(m.email)), str(b.gender, String(m.gender)),
      isDate(b.birthDate) ? b.birthDate : m.birth_date, b.heightCm ? num(b.heightCm) : m.height_cm,
      str(b.familyId, String(m.family_id)), str(b.notes, String(m.notes)),
      searchKey(name, phone, String(m.code)), gid(req), m.id);
    res.json({ member: decorateMember(gymOf(gid(req)), one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), m.id)!) });
  });
  app.delete('/api/members/:id', (req, res) => {
    const r = run('DELETE FROM members WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!num(r.changes)) return res.status(404).json({ error: 'العضو غير موجود' });
    audit(gid(req), req.auth!.sub, 'member.delete', 'member', int(req.params.id));
    res.json({ ok: true });
  });
  app.get('/api/members/:id/card', async (req, res) => {
    const gym = gymOf(gid(req));
    const m = one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!m) return res.status(404).json({ error: 'العضو غير موجود' });
    const qr = await QRCode.toDataURL(String(m.code), { width: 320, margin: 1 });
    const dec = decorateMember(gym, m);
    res.json({ member: dec, gym: pubGym(gym), qr });
  });
  app.post('/api/members/:id/metrics', (req, res) => {
    const m = one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!m) return res.status(404).json({ error: 'العضو غير موجود' });
    const weight = num(req.body?.weightKg);
    if (weight <= 0 || weight > 400) return res.status(400).json({ error: 'الوزن غير صالح' });
    const height = req.body?.heightCm ? num(req.body.heightCm) : (m.height_cm ? num(m.height_cm) : null);
    const date = isDate(req.body?.measuredOn) ? req.body.measuredOn : todayISO();
    const r = run('INSERT INTO metrics (gym_id, member_id, measured_on, weight_kg, height_cm, note) VALUES (?,?,?,?,?,?)',
      gid(req), m.id, date, weight, height, str(req.body?.note));
    res.status(201).json({ metric: { id: r.lastInsertRowid, measured_on: date, weight_kg: weight, height_cm: height, bmi: bmi(weight, height ?? 0) } });
  });

  // ---------- Memberships & payments ----------
  function createMembership(gymId: number, memberId: number, plan: Row, startDate: string, installmentsCount: number): Row {
    const gym = gymOf(gymId);
    const member = one('SELECT * FROM members WHERE gym_id=? AND id=?', gymId, memberId)!;
    let familyIndex = 0;
    if (String(member.family_id || '')) {
      const row = one(`SELECT COUNT(DISTINCT ms.member_id) AS c FROM memberships ms
        JOIN members mb ON mb.id=ms.member_id AND mb.gym_id=ms.gym_id
        WHERE ms.gym_id=? AND mb.family_id=? AND mb.id<>?`, gymId, member.family_id, memberId);
      familyIndex = num(row?.c);
    }
    const price = priceMembership(num(plan.price_minor), num(plan.joining_fee_minor), familyIndex, num(gym.family_discount_pct));
    const endDate = addDays(addMonthsClamped(startDate, num(plan.duration_months)), -1);
    const r = run(`INSERT INTO memberships (gym_id, member_id, plan_id, plan_name, duration_months, start_date, end_date,
      price_minor, discount_minor, joining_fee_minor, total_minor) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      gymId, memberId, plan.id, plan.name, plan.duration_months, startDate, endDate,
      price.priceMinor, price.discountMinor, price.joiningFeeMinor, price.totalMinor);
    const id = num(r.lastInsertRowid);
    for (const inst of installmentSchedule(price.totalMinor, installmentsCount, startDate))
      run('INSERT INTO installments (gym_id, membership_id, seq, due_date, amount_minor) VALUES (?,?,?,?,?)',
        gymId, id, inst.seq, inst.dueDate, inst.amountMinor);
    return one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gymId, id)!;
  }
  app.post('/api/memberships', (req, res) => {
    const member = one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), int(req.body?.memberId));
    const plan = one('SELECT * FROM plans WHERE gym_id=? AND id=?', gid(req), int(req.body?.planId));
    if (!member) return res.status(404).json({ error: 'العضو غير موجود' });
    if (!plan) return res.status(404).json({ error: 'الباقة غير موجودة' });
    const start = isDate(req.body?.startDate) ? req.body.startDate : todayISO();
    const ms = createMembership(gid(req), num(member.id), plan, start, Math.min(24, Math.max(1, int(req.body?.installments, 1))));
    audit(gid(req), req.auth!.sub, 'membership.create', 'membership', num(ms.id), String(member.name));
    notify(gid(req), 'membership_created', String(member.phone),
      `مرحبًا ${member.name}، تم تفعيل اشتراكك في ${gymOf(gid(req)).name} حتى ${ms.end_date}.`);
    res.status(201).json({ membership: decorateMembership(ms, num(gymOf(gid(req)).grace_days)) });
  });
  app.post('/api/memberships/:id/renew', (req, res) => {
    const old = one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!old) return res.status(404).json({ error: 'الاشتراك غير موجود' });
    const plan = one('SELECT * FROM plans WHERE gym_id=? AND id=?', gid(req), int(req.body?.planId, num(old.plan_id)));
    if (!plan) return res.status(404).json({ error: 'الباقة غير موجودة' });
    const defaultStart = String(old.end_date) >= todayISO() ? addDays(String(old.end_date), 1) : todayISO();
    const start = isDate(req.body?.startDate) ? req.body.startDate : defaultStart;
    const ms = createMembership(gid(req), num(old.member_id), plan, start, Math.min(24, Math.max(1, int(req.body?.installments, 1))));
    audit(gid(req), req.auth!.sub, 'membership.renew', 'membership', num(ms.id));
    res.status(201).json({ membership: decorateMembership(ms, num(gymOf(gid(req)).grace_days)) });
  });
  app.post('/api/memberships/:id/freeze', (req, res) => {
    const gym = gymOf(gid(req));
    const ms = one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!ms) return res.status(404).json({ error: 'الاشتراك غير موجود' });
    const result = planFreeze(
      { startDate: String(ms.start_date), endDate: String(ms.end_date), frozenFrom: ms.frozen_from as string, frozenUntil: ms.frozen_until as string, freezeDaysUsed: num(ms.freeze_days_used) },
      todayISO(), int(req.body?.days), num(gym.grace_days),
      { maxFreezeDays: num(gym.max_freeze_days), minFreezeDays: num(gym.min_freeze_days) });
    if (!result.ok) return res.status(400).json({ error: result.message, reason: result.reason });
    run('UPDATE memberships SET frozen_from=?, frozen_until=?, end_date=?, freeze_days_used=freeze_days_used+? WHERE gym_id=? AND id=?',
      result.frozenFrom, result.frozenUntil, result.newEndDate, result.days, gid(req), ms.id);
    audit(gid(req), req.auth!.sub, 'membership.freeze', 'membership', num(ms.id), `${result.days} يومًا`);
    res.json({ membership: decorateMembership(one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gid(req), ms.id)!, num(gym.grace_days)) });
  });
  app.post('/api/memberships/:id/unfreeze', (req, res) => {
    const gym = gymOf(gid(req));
    const ms = one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!ms) return res.status(404).json({ error: 'الاشتراك غير موجود' });
    const result = planUnfreeze(
      { startDate: String(ms.start_date), endDate: String(ms.end_date), frozenFrom: ms.frozen_from as string, frozenUntil: ms.frozen_until as string },
      todayISO());
    if (!result.ok) return res.status(400).json({ error: result.message });
    run(`UPDATE memberships SET frozen_from=NULL, frozen_until=NULL, end_date=?,
      freeze_days_used=MAX(0, freeze_days_used-?) WHERE gym_id=? AND id=?`,
      result.newEndDate, result.returnedDays, gid(req), ms.id);
    audit(gid(req), req.auth!.sub, 'membership.unfreeze', 'membership', num(ms.id));
    res.json({ membership: decorateMembership(one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gid(req), ms.id)!, num(gym.grace_days)) });
  });
  app.post('/api/memberships/:id/payments', async (req, res) => {
    const gym = gymOf(gid(req));
    const ms = one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!ms) return res.status(404).json({ error: 'الاشتراك غير موجود' });
    const amount = int(req.body?.amountMinor);
    if (amount <= 0) return res.status(400).json({ error: 'المبلغ يجب أن يكون أكبر من صفر' });
    const dec = decorateMembership(ms, num(gym.grace_days));
    if (amount > num(dec.balanceMinor)) return res.status(400).json({ error: `المبلغ أكبر من الرصيد المستحق (${moneyAr(num(dec.balanceMinor), String(gym.currency))})` });
    const receipt = `RC-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
    const r = run(`INSERT INTO payments (gym_id, membership_id, member_id, amount_minor, method, receipt_code, note)
      VALUES (?,?,?,?,?,?,?)`, gid(req), ms.id, ms.member_id, amount, str(req.body?.method, 'cash') || 'cash', receipt, str(req.body?.note));
    let remaining = amount;
    for (const inst of all('SELECT * FROM installments WHERE gym_id=? AND membership_id=? ORDER BY due_date, seq', gid(req), ms.id)) {
      if (remaining <= 0) break;
      const owed = num(inst.amount_minor) - num(inst.paid_minor);
      if (owed <= 0) continue;
      const pay = Math.min(owed, remaining);
      run('UPDATE installments SET paid_minor=paid_minor+? WHERE gym_id=? AND id=?', pay, gid(req), inst.id);
      remaining -= pay;
    }
    audit(gid(req), req.auth!.sub, 'payment.create', 'payment', num(r.lastInsertRowid), receipt);
    const member = one('SELECT * FROM members WHERE gym_id=? AND id=?', gid(req), ms.member_id);
    notify(gid(req), 'payment_received', String(member?.phone ?? ''),
      `تم استلام دفعة ${moneyAr(amount, String(gym.currency))} — إيصال ${receipt}. شكرًا ${member?.name ?? ''}.`);
    const qr = await QRCode.toDataURL(receipt, { width: 240, margin: 1 });
    res.status(201).json({
      payment: one('SELECT * FROM payments WHERE gym_id=? AND id=?', gid(req), r.lastInsertRowid),
      membership: decorateMembership(one('SELECT * FROM memberships WHERE gym_id=? AND id=?', gid(req), ms.id)!, num(gym.grace_days)),
      qr,
    });
  });
  app.get('/api/payments', (req, res) => {
    const rows = all(`SELECT p.*, m.name AS member_name FROM payments p
      JOIN members m ON m.id=p.member_id AND m.gym_id=p.gym_id
      WHERE p.gym_id=? ORDER BY p.paid_at DESC LIMIT 200`, gid(req));
    const overdue = all(`SELECT i.*, m.name AS member_name, m.phone, ms.member_id FROM installments i
      JOIN memberships ms ON ms.id=i.membership_id AND ms.gym_id=i.gym_id
      JOIN members m ON m.id=ms.member_id AND m.gym_id=i.gym_id
      WHERE i.gym_id=? AND i.paid_minor < i.amount_minor AND i.due_date < ? ORDER BY i.due_date`, gid(req), todayISO());
    res.json({ payments: rows, overdue });
  });
  app.get('/api/payments/:id/receipt', async (req, res) => {
    const p = one(`SELECT p.*, m.name AS member_name, m.code AS member_code FROM payments p
      JOIN members m ON m.id=p.member_id AND m.gym_id=p.gym_id WHERE p.gym_id=? AND p.id=?`, gid(req), int(req.params.id));
    if (!p) return res.status(404).json({ error: 'الإيصال غير موجود' });
    const qr = await QRCode.toDataURL(String(p.receipt_code), { width: 240, margin: 1 });
    res.json({ payment: p, gym: pubGym(gymOf(gid(req))), qr });
  });

  // ---------- Check-in desk ----------
  app.post('/api/checkin', (req, res) => {
    const gym = gymOf(gid(req));
    const code = str(req.body?.code).toUpperCase();
    if (!code) return res.status(400).json({ error: 'أدخل كود العضو' });
    const member = one('SELECT * FROM members WHERE gym_id=? AND UPPER(code)=?', gid(req), code);
    if (!member) return res.status(404).json({ error: 'كود العضو غير معروف', allowed: false });
    const ms = latestMembership(gid(req), num(member.id));
    if (!ms) return res.status(422).json({ error: 'لا يوجد اشتراك لهذا العضو', allowed: false, member: { id: member.id, name: member.name, code: member.code } });
    const dec = decorateMembership(ms, num(gym.grace_days));
    const decision = checkInDecision(dec.status as MembershipStatus);
    if (!decision.allowed)
      return res.status(422).json({ error: decision.message, allowed: false, warn: false, member: { id: member.id, name: member.name, code: member.code }, membership: dec });
    const existing = one(`SELECT * FROM checkins WHERE gym_id=? AND member_id=? AND date(checked_at)=date('now') ORDER BY id LIMIT 1`, gid(req), member.id);
    let checkin = existing;
    if (!existing) {
      const r = run('INSERT INTO checkins (gym_id, member_id, membership_id, method) VALUES (?,?,?,?)',
        gid(req), member.id, ms.id, str(req.body?.method, 'code') || 'code');
      checkin = one('SELECT * FROM checkins WHERE gym_id=? AND id=?', gid(req), r.lastInsertRowid);
      audit(gid(req), req.auth!.sub, 'checkin', 'member', num(member.id), String(member.code));
    }
    res.status(existing ? 200 : 201).json({
      allowed: true, warn: decision.warn, alreadyCheckedIn: Boolean(existing),
      message: existing ? 'مسجّل دخوله اليوم أصلًا' : decision.message,
      member: { id: member.id, name: member.name, code: member.code }, membership: dec, checkin,
    });
  });
  app.get('/api/checkins/today', (req, res) => {
    const rows = all(`SELECT c.*, m.name AS member_name, m.code AS member_code FROM checkins c
      JOIN members m ON m.id=c.member_id AND m.gym_id=c.gym_id
      WHERE c.gym_id=? AND date(c.checked_at)=date('now') ORDER BY c.checked_at DESC`, gid(req));
    res.json({ checkins: rows, count: rows.length });
  });
  app.get('/api/checkins', (req, res) => {
    const rows = all(`SELECT c.*, m.name AS member_name, m.code AS member_code FROM checkins c
      JOIN members m ON m.id=c.member_id AND m.gym_id=c.gym_id
      WHERE c.gym_id=? ORDER BY c.checked_at DESC LIMIT 200`, gid(req));
    res.json({ checkins: rows });
  });

  // ---------- Trainers ----------
  app.get('/api/trainers', (req, res) => {
    res.json({ trainers: all('SELECT * FROM trainers WHERE gym_id=? ORDER BY name', gid(req)) });
  });
  app.post('/api/trainers', (req, res) => {
    const b = req.body ?? {}; const name = str(b.name);
    if (!name) return res.status(400).json({ error: 'اسم المدرّب مطلوب' });
    const r = run(`INSERT INTO trainers (gym_id, name, phone, specialty, commission_pct, per_attendee_minor, active, search_key)
      VALUES (?,?,?,?,?,?,?,?)`, gid(req), name, b.phone ? normalizePhone(str(b.phone)) : '', str(b.specialty),
      Math.min(100, Math.max(0, int(b.commissionPct))), Math.max(0, int(b.perAttendeeMinor)),
      b.active === false ? 0 : 1, searchKey(name, str(b.specialty)));
    res.status(201).json({ trainer: one('SELECT * FROM trainers WHERE gym_id=? AND id=?', gid(req), r.lastInsertRowid) });
  });
  app.patch('/api/trainers/:id', (req, res) => {
    const t = one('SELECT * FROM trainers WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!t) return res.status(404).json({ error: 'المدرّب غير موجود' });
    const b = req.body ?? {};
    run(`UPDATE trainers SET name=?, phone=?, specialty=?, commission_pct=?, per_attendee_minor=?, active=? WHERE gym_id=? AND id=?`,
      str(b.name, String(t.name)), b.phone ? normalizePhone(str(b.phone)) : t.phone, str(b.specialty, String(t.specialty)),
      Math.min(100, Math.max(0, int(b.commissionPct, num(t.commission_pct)))),
      Math.max(0, int(b.perAttendeeMinor, num(t.per_attendee_minor))),
      b.active === undefined ? t.active : b.active ? 1 : 0, gid(req), t.id);
    res.json({ trainer: one('SELECT * FROM trainers WHERE gym_id=? AND id=?', gid(req), t.id) });
  });
  app.delete('/api/trainers/:id', (req, res) => {
    const r = run('UPDATE trainers SET active=0 WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!num(r.changes)) return res.status(404).json({ error: 'المدرّب غير موجود' });
    res.json({ ok: true });
  });
  app.get('/api/reports/trainers', (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(str(req.query.month)) ? str(req.query.month) : todayISO().slice(0, 7);
    const trainers = all('SELECT * FROM trainers WHERE gym_id=? ORDER BY name', gid(req)).map((t) => {
      const agg = one(`SELECT COUNT(DISTINCT s.id) AS sessions, COUNT(b.id) AS attendees,
          COALESCE(SUM(s.price_minor),0) AS revenue_minor
        FROM class_sessions s LEFT JOIN bookings b ON b.session_id=s.id AND b.gym_id=s.gym_id AND b.status='attended'
        WHERE s.gym_id=? AND s.trainer_id=? AND substr(s.date,1,7)=? AND s.status<>'cancelled'`, gid(req), t.id, month) ?? {};
      const revenueMinor = num(agg.revenue_minor); const attendees = num(agg.attendees);
      return {
        trainer: t, month, sessions: num(agg.sessions), attendees, revenueMinor,
        commissionMinor: trainerCommission({
          revenueMinor, attendees, commissionPct: num(t.commission_pct), perAttendeeMinor: num(t.per_attendee_minor),
        }),
      };
    });
    res.json({ month, trainers });
  });

  // ---------- Classes ----------
  const decorateSession = (s: Row): Row => {
    const booked = num(one(`SELECT COUNT(*) AS c FROM bookings WHERE gym_id=? AND session_id=? AND status IN ('booked','attended','no_show')`, s.gym_id, s.id)?.c);
    const waitlisted = num(one(`SELECT COUNT(*) AS c FROM bookings WHERE gym_id=? AND session_id=? AND status='waitlist'`, s.gym_id, s.id)?.c);
    const trainer = s.trainer_id ? one('SELECT name FROM trainers WHERE gym_id=? AND id=?', s.gym_id, s.trainer_id) : undefined;
    return { ...s, booked, waitlisted, occupancyPct: occupancyPct(num(s.capacity), booked), trainerName: trainer?.name ?? '' };
  };
  app.get('/api/classes/templates', (req, res) => {
    res.json({ templates: all('SELECT * FROM class_templates WHERE gym_id=? ORDER BY weekday, start_time', gid(req)) });
  });
  app.post('/api/classes/templates', (req, res) => {
    const b = req.body ?? {}; const name = str(b.name);
    if (!name) return res.status(400).json({ error: 'اسم الحصة مطلوب' });
    const trainerId = b.trainerId ? int(b.trainerId) : null;
    if (trainerId && !one('SELECT id FROM trainers WHERE gym_id=? AND id=?', gid(req), trainerId))
      return res.status(404).json({ error: 'المدرّب غير موجود' });
    const r = run(`INSERT INTO class_templates (gym_id, trainer_id, name, weekday, start_time, duration_min, capacity, price_minor)
      VALUES (?,?,?,?,?,?,?,?)`, gid(req), trainerId, name, Math.min(6, Math.max(0, int(b.weekday, 1))),
      /^\d{2}:\d{2}$/.test(str(b.startTime)) ? str(b.startTime) : '18:00',
      Math.max(10, int(b.durationMin, 60)), Math.max(1, int(b.capacity, 15)), Math.max(0, int(b.priceMinor)));
    res.status(201).json({ template: one('SELECT * FROM class_templates WHERE gym_id=? AND id=?', gid(req), r.lastInsertRowid) });
  });
  app.post('/api/classes/templates/:id/generate', (req, res) => {
    const t = one('SELECT * FROM class_templates WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!t) return res.status(404).json({ error: 'القالب غير موجود' });
    const weeks = Math.min(12, Math.max(1, int(req.body?.weeks, 4)));
    let created = 0;
    for (let offset = 0; offset < weeks * 7; offset++) {
      const date = addDays(todayISO(), offset);
      if (new Date(`${date}T00:00:00Z`).getUTCDay() !== num(t.weekday)) continue;
      if (one('SELECT id FROM class_sessions WHERE gym_id=? AND template_id=? AND date=?', gid(req), t.id, date)) continue;
      run(`INSERT INTO class_sessions (gym_id, template_id, trainer_id, name, date, start_time, duration_min, capacity, price_minor)
        VALUES (?,?,?,?,?,?,?,?,?)`, gid(req), t.id, t.trainer_id, t.name, date, t.start_time, t.duration_min, t.capacity, t.price_minor);
      created++;
    }
    res.status(201).json({ created });
  });
  app.get('/api/classes/sessions', (req, res) => {
    const from = isDate(req.query.from) ? String(req.query.from) : todayISO();
    const to = isDate(req.query.to) ? String(req.query.to) : addDays(from, 14);
    const rows = all(`SELECT * FROM class_sessions WHERE gym_id=? AND date>=? AND date<=? ORDER BY date, start_time`, gid(req), from, to)
      .map(decorateSession);
    res.json({ sessions: rows });
  });
  app.post('/api/classes/sessions', (req, res) => {
    const b = req.body ?? {}; const name = str(b.name);
    if (!name || !isDate(b.date)) return res.status(400).json({ error: 'اسم الحصة وتاريخها مطلوبان' });
    const trainerId = b.trainerId ? int(b.trainerId) : null;
    if (trainerId && !one('SELECT id FROM trainers WHERE gym_id=? AND id=?', gid(req), trainerId))
      return res.status(404).json({ error: 'المدرّب غير موجود' });
    const r = run(`INSERT INTO class_sessions (gym_id, trainer_id, name, date, start_time, duration_min, capacity, price_minor)
      VALUES (?,?,?,?,?,?,?,?)`, gid(req), trainerId, name, b.date,
      /^\d{2}:\d{2}$/.test(str(b.startTime)) ? str(b.startTime) : '18:00',
      Math.max(10, int(b.durationMin, 60)), Math.max(1, int(b.capacity, 15)), Math.max(0, int(b.priceMinor)));
    res.status(201).json({ session: decorateSession(one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', gid(req), r.lastInsertRowid)!) });
  });
  app.patch('/api/classes/sessions/:id', (req, res) => {
    const s = one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!s) return res.status(404).json({ error: 'الحصة غير موجودة' });
    const status = str(req.body?.status, String(s.status));
    if (!['scheduled', 'done', 'cancelled'].includes(status)) return res.status(400).json({ error: 'حالة غير صالحة' });
    run('UPDATE class_sessions SET status=? WHERE gym_id=? AND id=?', status, gid(req), s.id);
    res.json({ session: decorateSession(one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', gid(req), s.id)!) });
  });

  function bookMember(gym: Row, session: Row, memberId: number):
    { ok: true; booking: Row } | { ok: false; status: number; error: string } {
    const member = one('SELECT * FROM members WHERE gym_id=? AND id=?', gym.id, memberId);
    if (!member) return { ok: false, status: 404, error: 'العضو غير موجود' };
    if (String(session.status) === 'cancelled') return { ok: false, status: 400, error: 'الحصة ملغاة' };
    const win = bookingWindowCheck(String(session.date), String(session.start_time), new Date(),
      { openDaysBefore: num(gym.booking_open_days), closeHoursBefore: num(gym.booking_close_hours) });
    if (!win.ok) return { ok: false, status: 400, error: win.message! };
    const existing = one('SELECT * FROM bookings WHERE gym_id=? AND session_id=? AND member_id=?', gym.id, session.id, memberId);
    if (existing && ['booked', 'waitlist', 'attended'].includes(String(existing.status)))
      return { ok: false, status: 409, error: 'العضو حاجز أصلًا في هذه الحصة' };
    const booked = num(one(`SELECT COUNT(*) AS c FROM bookings WHERE gym_id=? AND session_id=? AND status IN ('booked','attended','no_show')`, gym.id, session.id)?.c);
    const status = capacityDecision(num(session.capacity), booked);
    let booking: Row;
    if (existing) {
      run('UPDATE bookings SET status=?, created_at=datetime(\'now\') WHERE gym_id=? AND id=?', status, gym.id, existing.id);
      booking = one('SELECT * FROM bookings WHERE gym_id=? AND id=?', gym.id, existing.id)!;
    } else {
      const r = run('INSERT INTO bookings (gym_id, session_id, member_id, status) VALUES (?,?,?,?)', gym.id, session.id, memberId, status);
      booking = one('SELECT * FROM bookings WHERE gym_id=? AND id=?', gym.id, r.lastInsertRowid)!;
    }
    notify(num(gym.id), status === 'booked' ? 'class_booked' : 'class_waitlist', String(member.phone),
      status === 'booked'
        ? `تم حجزك في حصة ${session.name} يوم ${session.date} الساعة ${session.start_time}.`
        : `أنت على قائمة الانتظار لحصة ${session.name} يوم ${session.date}.`);
    return { ok: true, booking };
  }
  function cancelBooking(gymId: number, bookingId: number): Row | null {
    const booking = one('SELECT * FROM bookings WHERE gym_id=? AND id=?', gymId, bookingId);
    if (!booking || String(booking.status) === 'cancelled') return null;
    const wasBooked = String(booking.status) === 'booked';
    run("UPDATE bookings SET status='cancelled' WHERE gym_id=? AND id=?", gymId, bookingId);
    let promoted: Row | null = null;
    if (wasBooked) {
      const allBookings = all('SELECT * FROM bookings WHERE gym_id=? AND session_id=? ORDER BY id', gymId, booking.session_id)
        .map((b) => ({ ...b, id: num(b.id), status: String(b.status) })) as (Row & {id:number;status:string})[];
      const next = nextWaitlist(allBookings);
      if (next) {
        run("UPDATE bookings SET status='booked' WHERE gym_id=? AND id=?", gymId, next.id);
        promoted = one('SELECT * FROM bookings WHERE gym_id=? AND id=?', gymId, next.id) ?? null;
        const member = one('SELECT * FROM members WHERE gym_id=? AND id=?', gymId, next.member_id);
        const session = one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', gymId, booking.session_id);
        if (member && session) notify(gymId, 'waitlist_promoted', String(member.phone),
          `توفر مكان! تم تأكيد حجزك في حصة ${session.name} يوم ${session.date} الساعة ${session.start_time}.`);
      }
    }
    return promoted;
  }
  app.post('/api/classes/sessions/:id/book', (req, res) => {
    const gym = gymOf(gid(req));
    const session = one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!session) return res.status(404).json({ error: 'الحصة غير موجودة' });
    const result = bookMember(gym, session, int(req.body?.memberId));
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ booking: result.booking, session: decorateSession(session) });
  });
  app.get('/api/classes/sessions/:id/bookings', (req, res) => {
    const session = one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!session) return res.status(404).json({ error: 'الحصة غير موجودة' });
    const bookings = all(`SELECT b.*, m.name AS member_name, m.code AS member_code, m.phone FROM bookings b
      JOIN members m ON m.id=b.member_id AND m.gym_id=b.gym_id
      WHERE b.gym_id=? AND b.session_id=? ORDER BY b.id`, gid(req), session.id);
    res.json({ session: decorateSession(session), bookings });
  });
  app.delete('/api/classes/bookings/:id', (req, res) => {
    const booking = one('SELECT * FROM bookings WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!booking) return res.status(404).json({ error: 'الحجز غير موجود' });
    const promoted = cancelBooking(gid(req), num(booking.id));
    res.json({ ok: true, promoted });
  });
  app.post('/api/classes/bookings/:id/attendance', (req, res) => {
    const booking = one('SELECT * FROM bookings WHERE gym_id=? AND id=?', gid(req), int(req.params.id));
    if (!booking) return res.status(404).json({ error: 'الحجز غير موجود' });
    const status = str(req.body?.status);
    if (!['attended', 'no_show', 'booked'].includes(status)) return res.status(400).json({ error: 'حالة حضور غير صالحة' });
    if (String(booking.status) === 'waitlist' || String(booking.status) === 'cancelled')
      return res.status(400).json({ error: 'لا يمكن تسجيل حضور لحجز غير مؤكد' });
    run('UPDATE bookings SET status=? WHERE gym_id=? AND id=?', status, gid(req), booking.id);
    if (status === 'attended') {
      const session = one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', gid(req), booking.session_id);
      const ms = latestMembership(gid(req), num(booking.member_id));
      if (session && String(session.date) === todayISO())
        run('INSERT INTO checkins (gym_id, member_id, membership_id, method, note) VALUES (?,?,?,?,?)',
          gid(req), booking.member_id, ms?.id ?? null, 'class', String(session.name));
    }
    res.json({ booking: one('SELECT * FROM bookings WHERE gym_id=? AND id=?', gid(req), booking.id) });
  });

  // ---------- Dashboard / reports / logs ----------
  app.get('/api/dashboard', (req, res) => {
    const gym = gymOf(gid(req)); const today = todayISO();
    const members = all('SELECT * FROM members WHERE gym_id=?', gid(req)).map((m) => decorateMember(gym, m));
    const memberships = all('SELECT * FROM memberships WHERE gym_id=?', gid(req))
      .map((m) => decorateMembership(m, num(gym.grace_days), today));
    const installments = all('SELECT * FROM installments WHERE gym_id=?', gid(req))
      .map((i) => ({ amountMinor: num(i.amount_minor), paidMinor: num(i.paid_minor), dueDate: String(i.due_date) }));
    const revenue = revenueSummary(
      memberships.map((m) => ({
        status: m.status as MembershipStatus, totalMinor: num(m.total_minor),
        durationMonths: num(m.duration_months), endDate: String(m.end_date),
      })), installments, today);
    const expiringSoon = members
      .filter((m) => { const ms = m.membership as Row | null; return ms && (ms.status === 'active' || ms.status === 'grace') && num(ms.daysLeft) <= 30; })
      .sort((a, b) => num((a.membership as Row).daysLeft) - num((b.membership as Row).daysLeft)).slice(0, 10);
    const churnList = members.filter((m) => (m.churn as Row).band !== 'low')
      .sort((a, b) => num((b.churn as Row).score) - num((a.churn as Row).score)).slice(0, 10);
    const todaySessions = all('SELECT * FROM class_sessions WHERE gym_id=? AND date=? ORDER BY start_time', gid(req), today)
      .map(decorateSession);
    const checkinsToday = num(one(`SELECT COUNT(*) AS c FROM checkins WHERE gym_id=? AND date(checked_at)=date('now')`, gid(req))?.c);
    const collectedThisMonth = num(one(`SELECT COALESCE(SUM(amount_minor),0) AS s FROM payments
      WHERE gym_id=? AND substr(paid_at,1,7)=?`, gid(req), today.slice(0, 7))?.s);
    res.json({
      gym: pubGym(gym), totalMembers: members.length, revenue, checkinsToday, collectedThisMonth,
      statusCounts: {
        active: memberships.filter((m) => m.status === 'active').length,
        frozen: memberships.filter((m) => m.status === 'frozen').length,
        grace: memberships.filter((m) => m.status === 'grace').length,
        expired: memberships.filter((m) => m.status === 'expired').length,
      },
      expiringSoon, churnList, todaySessions,
    });
  });
  const sendCsv = (res: Response, filename: string, csv: string) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  };
  app.get('/api/reports/members.csv', (req, res) => {
    const gym = gymOf(gid(req));
    const rows = all('SELECT * FROM members WHERE gym_id=? ORDER BY name', gid(req)).map((m) => {
      const d = decorateMember(gym, m); const ms = d.membership as Row | null;
      return [m.name, m.code, m.phone, ms?.plan_name ?? '', ms?.statusAr ?? 'بدون اشتراك', ms?.start_date ?? '', ms?.end_date ?? '',
        ms ? num(ms.balanceMinor) / 100 : '', (d.streaks as Row).lastVisit ?? '', (d.churn as Row).score];
    });
    sendCsv(res, 'nadi-members.csv', buildCsv(['الاسم', 'الكود', 'الهاتف', 'الباقة', 'الحالة', 'البداية', 'الانتهاء', 'الرصيد المستحق', 'آخر زيارة', 'مخاطر التسرب'], rows as (string|number|null|undefined)[][]));
  });
  app.get('/api/reports/payments.csv', (req, res) => {
    const rows = all(`SELECT p.*, m.name AS member_name FROM payments p
      JOIN members m ON m.id=p.member_id AND m.gym_id=p.gym_id WHERE p.gym_id=? ORDER BY p.paid_at`, gid(req))
      .map((p) => [p.paid_at, p.member_name, num(p.amount_minor) / 100, p.method, p.receipt_code, p.note]);
    sendCsv(res, 'nadi-payments.csv', buildCsv(['التاريخ', 'العضو', 'المبلغ', 'الطريقة', 'الإيصال', 'ملاحظة'], rows as (string|number|null|undefined)[][]));
  });
  app.get('/api/reports/attendance.csv', (req, res) => {
    const rows = all(`SELECT c.*, m.name AS member_name, m.code FROM checkins c
      JOIN members m ON m.id=c.member_id AND m.gym_id=c.gym_id WHERE c.gym_id=? ORDER BY c.checked_at`, gid(req))
      .map((c) => [c.checked_at, c.member_name, c.code, c.method, c.note]);
    sendCsv(res, 'nadi-attendance.csv', buildCsv(['الوقت', 'العضو', 'الكود', 'الطريقة', 'ملاحظة'], rows as (string|number|null|undefined)[][]));
  });
  app.get('/api/notifications', (req, res) =>
    res.json({ notifications: all('SELECT * FROM notifications WHERE gym_id=? ORDER BY id DESC LIMIT 100', gid(req)) }));
  app.get('/api/audit', (req, res) =>
    res.json({ audit: all('SELECT * FROM audit_log WHERE gym_id=? ORDER BY id DESC LIMIT 100', gid(req)) }));

  // ---------- Member portal (public, phone + code, generic errors) ----------
  const portalHits = new Map<string, { count: number; reset: number }>();
  const portalRateLimited = (key: string): boolean => {
    const now = Date.now(); const hit = portalHits.get(key);
    if (!hit || hit.reset < now) { portalHits.set(key, { count: 1, reset: now + 10 * 60000 }); return false; }
    hit.count++; return hit.count > 30;
  };
  const GENERIC = 'بيانات الدخول غير صحيحة — تحقق من رقم الهاتف وكود العضو';
  function portalMember(req: Request, res: Response): { gym: Row; member: Row } | null {
    const key = `${req.ip}:${req.params.slug}`;
    if (portalRateLimited(key)) { res.status(429).json({ error: 'محاولات كثيرة — حاول بعد قليل' }); return null; }
    const gym = one('SELECT * FROM gyms WHERE slug=?', str(req.params.slug).toLowerCase());
    const phone = normalizePhone(str(req.body?.phone));
    const code = str(req.body?.code).toUpperCase();
    const member = gym && phone && code
      ? one('SELECT * FROM members WHERE gym_id=? AND phone=? AND UPPER(code)=?', gym.id, phone, code)
      : undefined;
    if (!gym || !member) { res.status(401).json({ error: GENERIC }); return null; }
    return { gym, member };
  }
  function portalPayload(gym: Row, member: Row) {
    const dec = decorateMember(gym, member);
    const sessions = all(`SELECT * FROM class_sessions WHERE gym_id=? AND date>=? AND status='scheduled'
      ORDER BY date, start_time LIMIT 30`, gym.id, todayISO()).map((s) => {
      const d = decorateSession(s);
      const mine = one('SELECT status FROM bookings WHERE gym_id=? AND session_id=? AND member_id=?', gym.id, s.id, member.id);
      return { ...d, myBooking: mine && String(mine.status) !== 'cancelled' ? mine.status : null };
    });
    const checkins = all('SELECT checked_at, method FROM checkins WHERE gym_id=? AND member_id=? ORDER BY checked_at DESC LIMIT 20', gym.id, member.id);
    return {
      gym: { name: gym.name, slug: gym.slug, currency: gym.currency },
      member: { id: member.id, name: member.name, code: member.code },
      membership: dec.membership, streaks: dec.streaks, sessions, checkins,
    };
  }
  app.post('/api/portal/:slug/login', (req, res) => {
    const ctx = portalMember(req, res); if (!ctx) return;
    res.json(portalPayload(ctx.gym, ctx.member));
  });
  app.post('/api/portal/:slug/book', (req, res) => {
    const ctx = portalMember(req, res); if (!ctx) return;
    const session = one('SELECT * FROM class_sessions WHERE gym_id=? AND id=?', ctx.gym.id, int(req.body?.sessionId));
    if (!session) return res.status(404).json({ error: 'الحصة غير موجودة' });
    const result = bookMember(ctx.gym, session, num(ctx.member.id));
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ booking: result.booking, ...portalPayload(ctx.gym, ctx.member) });
  });
  app.post('/api/portal/:slug/cancel', (req, res) => {
    const ctx = portalMember(req, res); if (!ctx) return;
    const booking = one('SELECT * FROM bookings WHERE gym_id=? AND session_id=? AND member_id=?',
      ctx.gym.id, int(req.body?.sessionId), ctx.member.id);
    if (!booking || String(booking.status) === 'cancelled')
      return res.status(404).json({ error: 'الحجز غير موجود' });
    cancelBooking(num(ctx.gym.id), num(booking.id));
    res.json({ ok: true, ...portalPayload(ctx.gym, ctx.member) });
  });

  // ---------- Static client ----------
  const distClient = join(process.cwd(), 'dist-client');
  if (existsSync(distClient)) {
    app.use(express.static(distClient));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(join(distClient, 'index.html'));
    });
  }
  app.use('/api', (_req, res) => res.status(404).json({ error: 'المسار غير موجود' }));
  return app;
}
