// Nadi domain engine — pure, dependency-free. All money is integer minor units.
// Dates are ISO calendar dates (YYYY-MM-DD) handled in UTC to avoid TZ drift.

export const todayISO = (d = new Date()): string => d.toISOString().slice(0, 10);
const parse = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const isDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parse(s));
export function addDays(iso: string, days: number): string {
  return new Date(parse(iso) + days * 86400000).toISOString().slice(0, 10);
}
export const diffDays = (from: string, to: string): number =>
  Math.round((parse(to) - parse(from)) / 86400000);
/** Add months, clamping to month end (Jan 31 + 1mo = Feb 28/29). */
export function addMonthsClamped(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// ---------- Arabic text & phone ----------
export function normalizeArabic(input: string): string {
  return (input || '')
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[ً-ٰٟ]/g, '') // diacritics
    .replace(/ـ/g, '') // tatweel
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
export const searchKey = (...parts: (string | null | undefined)[]): string =>
  normalizeArabic(parts.filter(Boolean).join(' '));
export function normalizePhone(input: string): string {
  let p = normalizeArabic(input || '').replace(/[\s\-()]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('00')) p = p.slice(2);
  if (/^0\d{8,9}$/.test(p)) p = `970${p.slice(1)}`; // local PS mobile -> intl
  return p;
}
export const isValidPhone = (input: string): boolean => /^\d{9,15}$/.test(normalizePhone(input));
export const isValidSlug = (s: string): boolean => /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(s);
export function memberCode(seed: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let n = Math.abs(seed) + 7919; let out = '';
  for (let i = 0; i < 6; i++) { out += chars[n % chars.length]; n = Math.floor(n / chars.length) + 31 * (i + 1); }
  return `ND-${out}`;
}

// ---------- Membership lifecycle ----------
export type MembershipStatus = 'active' | 'frozen' | 'grace' | 'expired' | 'scheduled';
export interface MembershipLike {
  startDate: string; endDate: string;
  frozenFrom?: string | null; frozenUntil?: string | null;
}
export function membershipStatus(m: MembershipLike, today: string, graceDays: number): MembershipStatus {
  if (today < m.startDate) return 'scheduled';
  if (m.frozenFrom && m.frozenUntil && today >= m.frozenFrom && today <= m.frozenUntil) return 'frozen';
  if (today <= m.endDate) return 'active';
  if (today <= addDays(m.endDate, graceDays)) return 'grace';
  return 'expired';
}
export const STATUS_AR: Record<MembershipStatus, string> = {
  active: 'فعّال', frozen: 'مجمّد', grace: 'فترة سماح', expired: 'منتهي', scheduled: 'لم يبدأ بعد',
};
export interface FreezePolicy { maxFreezeDays: number; minFreezeDays: number }
export type FreezeResult =
  | { ok: true; frozenFrom: string; frozenUntil: string; newEndDate: string; days: number }
  | { ok: false; reason: string; message: string };
export function planFreeze(
  m: MembershipLike & { freezeDaysUsed: number }, today: string, days: number,
  graceDays: number, policy: FreezePolicy,
): FreezeResult {
  const status = membershipStatus(m, today, graceDays);
  if (status === 'expired' || status === 'grace')
    return { ok: false, reason: 'expired', message: 'لا يمكن تجميد اشتراك منتهي' };
  if (status === 'frozen') return { ok: false, reason: 'already_frozen', message: 'الاشتراك مجمّد أصلًا' };
  if (!Number.isInteger(days) || days < policy.minFreezeDays)
    return { ok: false, reason: 'too_short', message: `الحد الأدنى للتجميد ${policy.minFreezeDays} أيام` };
  if (m.freezeDaysUsed + days > policy.maxFreezeDays)
    return { ok: false, reason: 'quota', message: `تجاوزت الحد الأقصى للتجميد (${policy.maxFreezeDays} يومًا)` };
  return {
    ok: true, days, frozenFrom: today, frozenUntil: addDays(today, days - 1),
    newEndDate: addDays(m.endDate, days), // freeze pauses: expiry extends by frozen days
  };
}
/** Early unfreeze: give back the unused frozen days from the extended expiry. */
export function planUnfreeze(m: MembershipLike, today: string): { ok: boolean; newEndDate: string; returnedDays: number; message?: string } {
  if (!m.frozenFrom || !m.frozenUntil || today < m.frozenFrom || today > m.frozenUntil)
    return { ok: false, newEndDate: m.endDate, returnedDays: 0, message: 'الاشتراك غير مجمّد حاليًا' };
  const returnedDays = diffDays(today, m.frozenUntil) + 1;
  return { ok: true, returnedDays, newEndDate: addDays(m.endDate, -returnedDays) };
}
export function checkInDecision(status: MembershipStatus): { allowed: boolean; warn: boolean; message: string } {
  switch (status) {
    case 'active': return { allowed: true, warn: false, message: 'أهلًا وسهلًا! تم تسجيل الدخول' };
    case 'grace': return { allowed: true, warn: true, message: 'تنبيه: الاشتراك في فترة السماح — يُرجى التجديد قريبًا' };
    case 'frozen': return { allowed: false, warn: false, message: 'الاشتراك مجمّد حاليًا — لا يمكن الدخول' };
    case 'expired': return { allowed: false, warn: false, message: 'الاشتراك منتهي — يُرجى التجديد' };
    case 'scheduled': return { allowed: false, warn: false, message: 'الاشتراك لم يبدأ بعد' };
  }
}

// ---------- Pricing ----------
export interface PriceBreakdown { priceMinor: number; discountMinor: number; joiningFeeMinor: number; totalMinor: number }
/** Family discount applies to the 2nd and later family member (familyIndex >= 1). */
export function priceMembership(
  priceMinor: number, joiningFeeMinor: number, familyIndex: number, familyDiscountPct: number,
): PriceBreakdown {
  const discountMinor = familyIndex >= 1 ? Math.round((priceMinor * familyDiscountPct) / 100) : 0;
  return { priceMinor, discountMinor, joiningFeeMinor, totalMinor: priceMinor - discountMinor + joiningFeeMinor };
}
export interface Installment { seq: number; dueDate: string; amountMinor: number }
/** Split total into n monthly installments; remainder goes to the first ones. */
export function installmentSchedule(totalMinor: number, count: number, firstDue: string): Installment[] {
  const n = Math.max(1, Math.floor(count));
  const base = Math.floor(totalMinor / n);
  const remainder = totalMinor - base * n;
  return Array.from({ length: n }, (_, i) => ({
    seq: i + 1,
    dueDate: addMonthsClamped(firstDue, i),
    amountMinor: base + (i < remainder ? 1 : 0),
  }));
}
export type InstallmentStatus = 'paid' | 'partial' | 'due' | 'overdue';
export function installmentStatus(amountMinor: number, paidMinor: number, dueDate: string, today: string): InstallmentStatus {
  if (paidMinor >= amountMinor) return 'paid';
  if (dueDate < today) return 'overdue';
  return paidMinor > 0 ? 'partial' : 'due';
}

// ---------- Classes: capacity, waitlist, booking window ----------
export interface BookingWindow { openDaysBefore: number; closeHoursBefore: number }
export function bookingWindowCheck(
  sessionDate: string, startTime: string, now: Date, window: BookingWindow,
): { ok: boolean; reason?: string; message?: string } {
  const start = new Date(`${sessionDate}T${startTime}:00Z`).getTime();
  const opens = start - window.openDaysBefore * 86400000;
  const closes = start - window.closeHoursBefore * 3600000;
  if (now.getTime() < opens) return { ok: false, reason: 'not_open', message: `الحجز يفتح قبل ${window.openDaysBefore} أيام من الحصة` };
  if (now.getTime() > closes) return { ok: false, reason: 'closed', message: 'أُغلق الحجز لهذه الحصة' };
  return { ok: true };
}
export function capacityDecision(capacity: number, bookedCount: number): 'booked' | 'waitlist' {
  return bookedCount < capacity ? 'booked' : 'waitlist';
}
/** FIFO: earliest waitlisted booking (by created order) is promoted first. */
export function nextWaitlist<T extends { id: number; status: string }>(bookings: T[]): T | null {
  const waiting = bookings.filter((b) => b.status === 'waitlist').sort((a, b) => a.id - b.id);
  return waiting[0] ?? null;
}
export const occupancyPct = (capacity: number, booked: number): number =>
  capacity <= 0 ? 0 : Math.min(100, Math.round((booked / capacity) * 100));

// ---------- Trainer commission ----------
export interface CommissionInput { revenueMinor: number; attendees: number; commissionPct: number; perAttendeeMinor: number }
export function trainerCommission(i: CommissionInput): number {
  return Math.round((i.revenueMinor * i.commissionPct) / 100) + i.attendees * i.perAttendeeMinor;
}

// ---------- Attendance streaks ----------
export interface Streaks { currentWeeks: number; longestWeeks: number; lastVisit: string | null; visitsThisMonth: number; totalVisits: number }
const weekKey = (iso: string): number => Math.floor(parse(iso) / (7 * 86400000));
export function attendanceStreaks(dates: string[], today: string): Streaks {
  const days = [...new Set(dates.map((d) => d.slice(0, 10)))].sort();
  if (!days.length) return { currentWeeks: 0, longestWeeks: 0, lastVisit: null, visitsThisMonth: 0, totalVisits: 0 };
  const weeks = [...new Set(days.map(weekKey))].sort((a, b) => a - b);
  let longest = 1; let run = 1;
  for (let i = 1; i < weeks.length; i++) { run = weeks[i] === weeks[i - 1] + 1 ? run + 1 : 1; longest = Math.max(longest, run); }
  const thisWeek = weekKey(today);
  let current = 0;
  if (weeks[weeks.length - 1] >= thisWeek - 1) {
    current = 1;
    for (let i = weeks.length - 1; i > 0 && weeks[i - 1] === weeks[i] - 1; i--) current++;
  }
  return {
    currentWeeks: current, longestWeeks: longest, lastVisit: days[days.length - 1],
    visitsThisMonth: days.filter((d) => d.slice(0, 7) === today.slice(0, 7)).length,
    totalVisits: days.length,
  };
}

// ---------- Churn risk ----------
export type ChurnBand = 'low' | 'medium' | 'high';
export function churnRisk(input: {
  daysAbsent: number | null; daysToExpiry: number; overdueMinor: number; status: MembershipStatus;
}): { score: number; band: ChurnBand; reasons: string[] } {
  let score = 0; const reasons: string[] = [];
  if (input.daysAbsent === null) { score += 30; reasons.push('لم يحضر أبدًا'); }
  else if (input.daysAbsent >= 30) { score += 40; reasons.push(`غائب منذ ${input.daysAbsent} يومًا`); }
  else if (input.daysAbsent >= 14) { score += 25; reasons.push(`غائب منذ ${input.daysAbsent} يومًا`); }
  else if (input.daysAbsent >= 7) { score += 10; reasons.push(`غائب منذ ${input.daysAbsent} أيام`); }
  if (input.status === 'expired') { score += 40; reasons.push('الاشتراك منتهي'); }
  else if (input.status === 'grace') { score += 30; reasons.push('في فترة السماح'); }
  else if (input.daysToExpiry <= 7) { score += 20; reasons.push('ينتهي خلال أسبوع'); }
  else if (input.daysToExpiry <= 30) { score += 10; reasons.push('ينتهي خلال شهر'); }
  if (input.overdueMinor > 0) { score += 20; reasons.push('دفعات متأخرة'); }
  score = Math.min(100, score);
  return { score, band: score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low', reasons };
}

// ---------- Body metrics ----------
export function bmi(weightKg: number, heightCm: number): { value: number; category: string } {
  if (weightKg <= 0 || heightCm <= 0) return { value: 0, category: '—' };
  const value = Math.round((weightKg / Math.pow(heightCm / 100, 2)) * 10) / 10;
  const category = value < 18.5 ? 'نقص وزن' : value < 25 ? 'طبيعي' : value < 30 ? 'وزن زائد' : 'سمنة';
  return { value, category };
}
export function weightTrend(points: { date: string; weightKg: number }[]): {
  changeKg: number; direction: 'down' | 'up' | 'stable' | 'none'; first: number | null; last: number | null;
} {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) return { changeKg: 0, direction: 'none', first: sorted[0]?.weightKg ?? null, last: sorted[0]?.weightKg ?? null };
  const changeKg = Math.round((sorted[sorted.length - 1].weightKg - sorted[0].weightKg) * 10) / 10;
  return {
    changeKg, first: sorted[0].weightKg, last: sorted[sorted.length - 1].weightKg,
    direction: Math.abs(changeKg) < 0.5 ? 'stable' : changeKg < 0 ? 'down' : 'up',
  };
}

// ---------- Revenue ----------
export interface RevenueSummary {
  mrrMinor: number; collectedMinor: number; outstandingMinor: number; overdueMinor: number;
  expiring7: number; expiring30: number; activeCount: number;
}
export function revenueSummary(
  memberships: { status: MembershipStatus; totalMinor: number; durationMonths: number; endDate: string }[],
  installments: { amountMinor: number; paidMinor: number; dueDate: string }[],
  today: string,
): RevenueSummary {
  const active = memberships.filter((m) => m.status === 'active' || m.status === 'frozen' || m.status === 'grace');
  const mrrMinor = active.reduce((s, m) => s + Math.round(m.totalMinor / Math.max(1, m.durationMonths)), 0);
  let collectedMinor = 0; let outstandingMinor = 0; let overdueMinor = 0;
  for (const i of installments) {
    collectedMinor += i.paidMinor;
    const owed = Math.max(0, i.amountMinor - i.paidMinor);
    outstandingMinor += owed;
    if (owed > 0 && i.dueDate < today) overdueMinor += owed;
  }
  const expiring = (days: number) => memberships.filter(
    (m) => (m.status === 'active' || m.status === 'grace') && diffDays(today, m.endDate) >= 0 && diffDays(today, m.endDate) <= days,
  ).length;
  return { mrrMinor, collectedMinor, outstandingMinor, overdueMinor, expiring7: expiring(7), expiring30: expiring(30), activeCount: active.length };
}

// ---------- CSV (UTF-8 BOM so Excel renders Arabic) ----------
export const csvCell = (v: string | number | null | undefined): string => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function buildCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export const moneyAr = (minor: number, currency = 'ILS'): string => {
  const symbol = currency === 'ILS' ? '₪' : currency === 'JOD' ? 'د.أ' : currency === 'EGP' ? 'ج.م' : currency;
  return `${(minor / 100).toFixed(2)} ${symbol}`;
};
