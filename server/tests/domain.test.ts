import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, addMonthsClamped, attendanceStreaks, bmi, bookingWindowCheck, buildCsv,
  capacityDecision, checkInDecision, churnRisk, diffDays, installmentSchedule, installmentStatus,
  memberCode, membershipStatus, nextWaitlist, normalizeArabic, normalizePhone, occupancyPct,
  planFreeze, planUnfreeze, priceMembership, revenueSummary, trainerCommission, weightTrend,
} from '../src/domain.js';

test('arabic normalization: ة/ه ي/ى hamza diacritics tatweel digits', () => {
  assert.equal(normalizeArabic('مَدْرَسَةٌ'), 'مدرسه');
  assert.equal(normalizeArabic('أحمد إبراهيم آدم'), 'احمد ابراهيم ادم');
  assert.equal(normalizeArabic('موسىٰ'), 'موسي');
  assert.equal(normalizeArabic('نـــادي'), 'نادي');
  assert.equal(normalizeArabic('٠٥٩٩'), '0599');
});
test('phone normalization: local, intl, arabic digits', () => {
  assert.equal(normalizePhone('0599 123 456'), '970599123456');
  assert.equal(normalizePhone('+970-599-123456'), '970599123456');
  assert.equal(normalizePhone('٠٠٩٧٠٥٩٩١٢٣٤٥٦'), '970599123456');
});
test('addMonthsClamped month-end', () => {
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsClamped('2024-01-31', 1), '2024-02-29');
  assert.equal(addMonthsClamped('2026-12-15', 3), '2027-03-15');
});
test('membership status derivation incl grace and frozen', () => {
  const m = { startDate: '2026-01-01', endDate: '2026-01-31' };
  assert.equal(membershipStatus(m, '2025-12-31', 7), 'scheduled');
  assert.equal(membershipStatus(m, '2026-01-31', 7), 'active');
  assert.equal(membershipStatus(m, '2026-02-05', 7), 'grace');
  assert.equal(membershipStatus(m, '2026-02-08', 7), 'expired');
  assert.equal(membershipStatus({ ...m, frozenFrom: '2026-01-10', frozenUntil: '2026-01-19' }, '2026-01-15', 7), 'frozen');
});
test('freeze extends expiry by frozen days', () => {
  const r = planFreeze({ startDate: '2026-01-01', endDate: '2026-03-31', freezeDaysUsed: 0 }, '2026-02-01', 10, 7, { maxFreezeDays: 30, minFreezeDays: 3 });
  assert.ok(r.ok); if (r.ok) { assert.equal(r.newEndDate, '2026-04-10'); assert.equal(r.frozenUntil, '2026-02-10'); }
});
test('freeze rejected: expired, too short, quota, already frozen', () => {
  const base = { startDate: '2026-01-01', endDate: '2026-01-31', freezeDaysUsed: 0 };
  const pol = { maxFreezeDays: 30, minFreezeDays: 3 };
  assert.equal(planFreeze(base, '2026-03-01', 10, 7, pol).ok, false);
  assert.equal(planFreeze(base, '2026-01-10', 2, 7, pol).ok, false);
  assert.equal(planFreeze({ ...base, freezeDaysUsed: 25 }, '2026-01-10', 10, 7, pol).ok, false);
  assert.equal(planFreeze({ ...base, frozenFrom: '2026-01-05', frozenUntil: '2026-01-20' }, '2026-01-10', 5, 7, pol).ok, false);
});
test('early unfreeze returns unused days', () => {
  const m = { startDate: '2026-01-01', endDate: '2026-04-10', frozenFrom: '2026-02-01', frozenUntil: '2026-02-10' };
  const r = planUnfreeze(m, '2026-02-06');
  assert.ok(r.ok); assert.equal(r.returnedDays, 5); assert.equal(r.newEndDate, '2026-04-05');
  assert.equal(planUnfreeze(m, '2026-03-01').ok, false);
});
test('check-in decisions per status', () => {
  assert.deepEqual([checkInDecision('active').allowed, checkInDecision('active').warn], [true, false]);
  assert.deepEqual([checkInDecision('grace').allowed, checkInDecision('grace').warn], [true, true]);
  assert.equal(checkInDecision('frozen').allowed, false);
  assert.equal(checkInDecision('expired').allowed, false);
  assert.match(checkInDecision('expired').message, /منتهي/);
});
test('family discount only from 2nd member', () => {
  assert.equal(priceMembership(120000, 0, 0, 15).totalMinor, 120000);
  const second = priceMembership(120000, 5000, 1, 15);
  assert.equal(second.discountMinor, 18000); assert.equal(second.totalMinor, 107000);
});
test('installment schedule splits remainder, clamps month end', () => {
  const s = installmentSchedule(100001, 3, '2026-01-31');
  assert.deepEqual(s.map((i) => i.amountMinor), [33334, 33334, 33333]);
  assert.equal(s.reduce((a, i) => a + i.amountMinor, 0), 100001);
  assert.equal(s[1].dueDate, '2026-02-28');
});
test('installment status', () => {
  assert.equal(installmentStatus(100, 100, '2026-01-01', '2026-02-01'), 'paid');
  assert.equal(installmentStatus(100, 0, '2026-01-01', '2026-02-01'), 'overdue');
  assert.equal(installmentStatus(100, 50, '2026-03-01', '2026-02-01'), 'partial');
  assert.equal(installmentStatus(100, 0, '2026-03-01', '2026-02-01'), 'due');
});
test('booking window opens/closes', () => {
  const w = { openDaysBefore: 7, closeHoursBefore: 2 };
  assert.equal(bookingWindowCheck('2026-02-10', '18:00', new Date('2026-02-01T10:00:00Z'), w).ok, false);
  assert.equal(bookingWindowCheck('2026-02-10', '18:00', new Date('2026-02-05T10:00:00Z'), w).ok, true);
  assert.equal(bookingWindowCheck('2026-02-10', '18:00', new Date('2026-02-10T17:00:00Z'), w).ok, false);
});
test('capacity + waitlist FIFO promotion', () => {
  assert.equal(capacityDecision(2, 1), 'booked');
  assert.equal(capacityDecision(2, 2), 'waitlist');
  const bookings = [{ id: 5, status: 'waitlist' }, { id: 3, status: 'waitlist' }, { id: 1, status: 'booked' }];
  assert.equal(nextWaitlist(bookings)?.id, 3);
  assert.equal(nextWaitlist([{ id: 1, status: 'booked' }]), null);
  assert.equal(occupancyPct(8, 6), 75);
});
test('trainer commission pct + per attendee', () => {
  assert.equal(trainerCommission({ revenueMinor: 30000, attendees: 10, commissionPct: 10, perAttendeeMinor: 0 }), 3000);
  assert.equal(trainerCommission({ revenueMinor: 0, attendees: 10, commissionPct: 0, perAttendeeMinor: 500 }), 5000);
  assert.equal(trainerCommission({ revenueMinor: 10000, attendees: 4, commissionPct: 15, perAttendeeMinor: 250 }), 2500);
});
test('attendance streaks weekly current/longest', () => {
  const today = '2026-03-16'; // Monday-ish anchor; weeks are epoch buckets
  const dates = [addDays(today, -1), addDays(today, -8), addDays(today, -15), addDays(today, -40)];
  const s = attendanceStreaks(dates, today);
  assert.ok(s.currentWeeks >= 3); assert.ok(s.longestWeeks >= 3);
  assert.equal(s.lastVisit, addDays(today, -1));
  assert.equal(attendanceStreaks([], today).currentWeeks, 0);
});
test('streak breaks after absence; visits this month', () => {
  const s = attendanceStreaks(['2026-03-02', '2026-03-05', '2026-02-10'], '2026-03-20');
  assert.equal(s.visitsThisMonth, 2); assert.equal(s.totalVisits, 3); assert.equal(s.lastVisit, '2026-03-05');
});
test('churn risk bands and reasons', () => {
  assert.equal(churnRisk({ daysAbsent: 1, daysToExpiry: 90, overdueMinor: 0, status: 'active' }).band, 'low');
  const high = churnRisk({ daysAbsent: 45, daysToExpiry: -5, overdueMinor: 5000, status: 'expired' });
  assert.equal(high.band, 'high'); assert.ok(high.reasons.length >= 3); assert.ok(high.score <= 100);
  assert.equal(churnRisk({ daysAbsent: null, daysToExpiry: 5, overdueMinor: 0, status: 'active' }).band, 'high');
});
test('BMI value and categories', () => {
  assert.deepEqual(bmi(70, 175), { value: 22.9, category: 'طبيعي' });
  assert.equal(bmi(50, 175).category, 'نقص وزن');
  assert.equal(bmi(95, 175).category, 'سمنة');
  assert.equal(bmi(0, 175).value, 0);
});
test('weight trend direction', () => {
  const t = weightTrend([{ date: '2026-01-01', weightKg: 92 }, { date: '2026-03-01', weightKg: 87 }]);
  assert.equal(t.changeKg, -5); assert.equal(t.direction, 'down');
  assert.equal(weightTrend([{ date: '2026-01-01', weightKg: 80 }]).direction, 'none');
  assert.equal(weightTrend([{ date: '2026-01-01', weightKg: 80 }, { date: '2026-02-01', weightKg: 80.2 }]).direction, 'stable');
});
test('revenue: MRR, collected, outstanding, overdue, expiring buckets', () => {
  const today = '2026-03-01';
  const r = revenueSummary(
    [
      { status: 'active', totalMinor: 120000, durationMonths: 12, endDate: '2026-03-05' },
      { status: 'active', totalMinor: 15000, durationMonths: 1, endDate: '2026-03-25' },
      { status: 'expired', totalMinor: 15000, durationMonths: 1, endDate: '2026-01-01' },
    ],
    [
      { amountMinor: 10000, paidMinor: 10000, dueDate: '2026-02-01' },
      { amountMinor: 10000, paidMinor: 2500, dueDate: '2026-02-15' },
      { amountMinor: 10000, paidMinor: 0, dueDate: '2026-04-01' },
    ], today);
  assert.equal(r.mrrMinor, 25000);
  assert.equal(r.collectedMinor, 12500);
  assert.equal(r.outstandingMinor, 17500);
  assert.equal(r.overdueMinor, 7500);
  assert.equal(r.expiring7, 1); assert.equal(r.expiring30, 2); assert.equal(r.activeCount, 2);
});
test('CSV has UTF-8 BOM and escapes quotes', () => {
  const csv = buildCsv(['الاسم', 'ملاحظة'], [['أحمد', 'قال "مرحبا"']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('""مرحبا""'));
  assert.ok(Buffer.from(csv, 'utf8').subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
});
test('member code shape and date diff', () => {
  assert.match(memberCode(42), /^ND-[A-Z0-9]{6}$/);
  assert.equal(diffDays('2026-01-01', '2026-01-31'), 30);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});
