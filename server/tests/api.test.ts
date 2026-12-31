import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { seedDemo } from '../src/seed.js';
import { addDays, todayISO } from '../src/domain.js';

const db = openDb(':memory:');
seedDemo(db);
const server = createApp(db).listen(0);
let base = '';
before(() => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(() => server.close());

async function call(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, any> = {};
  try { data = JSON.parse(text); } catch { /* csv etc */ }
  return { status: res.status, data, text, headers: res.headers };
}
let token = '';
let memberId = 0; let memberCode = ''; let membershipId = 0; let planId = 0;

test('health', async () => {
  const r = await call('/api/health');
  assert.equal(r.status, 200); assert.equal(r.data.app, 'nadi');
});
test('demo login + me', async () => {
  const r = await call('/api/auth/login', { method: 'POST', body: { email: 'demo@nadi.app', password: 'demo1234' } });
  assert.equal(r.status, 200); token = r.data.token;
  assert.equal(r.data.gym.slug, 'nadi-demo');
  const me = await call('/api/me', { token });
  assert.equal(me.data.gym.name, 'نادي الطاقة');
});
test('login rejects wrong password; protected routes need auth', async () => {
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'demo@nadi.app', password: 'wrong-pass' } })).status, 401);
  assert.equal((await call('/api/members')).status, 401);
  assert.equal((await call('/api/members', { token: 'bad.token.here' })).status, 401);
});
test('dashboard reflects seed', async () => {
  const r = await call('/api/dashboard', { token });
  assert.equal(r.status, 200);
  assert.equal(r.data.totalMembers, 10);
  assert.ok(r.data.revenue.mrrMinor > 0);
  assert.ok(r.data.statusCounts.active >= 5);
  assert.equal(r.data.statusCounts.frozen, 1);
  assert.ok(Array.isArray(r.data.churnList));
});
test('members search is arabic-normalized', async () => {
  const r = await call(`/api/members?q=${encodeURIComponent('احمد الخطيب')}`, { token });
  assert.equal(r.data.members.length, 1);
  assert.equal(r.data.members[0].code, 'ND-DEMO01');
  const byCode = await call('/api/members?q=ND-DEMO03', { token });
  assert.equal(byCode.data.members.length, 1);
});
test('create plan + member + membership with installments', async () => {
  const p = await call('/api/plans', { method: 'POST', token, body: { name: 'باقة اختبار', durationMonths: 3, priceMinor: 30000, joiningFeeMinor: 6000 } });
  assert.equal(p.status, 201); planId = p.data.plan.id;
  const m = await call('/api/members', { method: 'POST', token, body: { name: 'عضو اختبار', phone: '0599222001', heightCm: 180 } });
  assert.equal(m.status, 201); memberId = m.data.member.id; memberCode = m.data.member.code;
  assert.match(memberCode, /^ND-/);
  const ms = await call('/api/memberships', { method: 'POST', token, body: { memberId, planId, installments: 3 } });
  assert.equal(ms.status, 201); membershipId = ms.data.membership.id;
  assert.equal(ms.data.membership.total_minor, 36000);
  assert.equal(ms.data.membership.installments.length, 3);
  assert.equal(ms.data.membership.status, 'active');
});
test('duplicate phone rejected', async () => {
  const r = await call('/api/members', { method: 'POST', token, body: { name: 'آخر', phone: '+970599222001' } });
  assert.equal(r.status, 409);
});
test('payment allocates installments, receipt QR, overpay rejected', async () => {
  const pay = await call(`/api/memberships/${membershipId}/payments`, { method: 'POST', token, body: { amountMinor: 12000, method: 'cash' } });
  assert.equal(pay.status, 201);
  assert.ok(pay.data.payment.receipt_code.startsWith('RC-'));
  assert.ok(String(pay.data.qr).startsWith('data:image/png'));
  assert.equal(pay.data.membership.balanceMinor, 24000);
  assert.equal(pay.data.membership.installments[0].status, 'paid');
  const over = await call(`/api/memberships/${membershipId}/payments`, { method: 'POST', token, body: { amountMinor: 999999 } });
  assert.equal(over.status, 400);
  const receipt = await call(`/api/payments/${pay.data.payment.id}/receipt`, { token });
  assert.equal(receipt.data.payment.member_name, 'عضو اختبار');
});
test('freeze then unfreeze adjusts expiry; double freeze rejected', async () => {
  const before = (await call(`/api/members/${memberId}`, { token })).data.memberships[0];
  const f = await call(`/api/memberships/${membershipId}/freeze`, { method: 'POST', token, body: { days: 10 } });
  assert.equal(f.status, 200); assert.equal(f.data.membership.status, 'frozen');
  assert.equal(f.data.membership.end_date, addDays(before.end_date, 10));
  assert.equal((await call(`/api/memberships/${membershipId}/freeze`, { method: 'POST', token, body: { days: 5 } })).status, 400);
  const u = await call(`/api/memberships/${membershipId}/unfreeze`, { method: 'POST', token, body: {} });
  assert.equal(u.status, 200); assert.equal(u.data.membership.status, 'active');
  assert.equal(u.data.membership.end_date, before.end_date);
});
test('check-in: active allowed, duplicate flagged, frozen/expired rejected', async () => {
  const ok = await call('/api/checkin', { method: 'POST', token, body: { code: memberCode } });
  assert.equal(ok.status, 201); assert.equal(ok.data.allowed, true);
  const dup = await call('/api/checkin', { method: 'POST', token, body: { code: memberCode } });
  assert.equal(dup.data.alreadyCheckedIn, true);
  const frozen = await call('/api/checkin', { method: 'POST', token, body: { code: 'ND-DEMO08' } });
  assert.equal(frozen.status, 422); assert.match(frozen.data.error, /مجمّد/);
  const expired = await call('/api/checkin', { method: 'POST', token, body: { code: 'ND-DEMO06' } });
  assert.equal(expired.status, 422); assert.match(expired.data.error, /منتهي/);
  assert.equal((await call('/api/checkin', { method: 'POST', token, body: { code: 'ND-NOPE99' } })).status, 404);
  const today = await call('/api/checkins/today', { token });
  assert.ok(today.data.count >= 1);
});
test('class booking capacity, waitlist, promotion on cancel, attendance/no-show', async () => {
  const s = await call('/api/classes/sessions', {
    method: 'POST', token,
    body: { name: 'حصة اختبار', date: addDays(todayISO(), 1), startTime: '18:00', capacity: 1, priceMinor: 3000 },
  });
  assert.equal(s.status, 201);
  const sessionId = s.data.session.id;
  const members = (await call('/api/members', { token })).data.members;
  const [a, b] = [members[0].id, members[1].id];
  const b1 = await call(`/api/classes/sessions/${sessionId}/book`, { method: 'POST', token, body: { memberId: a } });
  assert.equal(b1.data.booking.status, 'booked');
  const b2 = await call(`/api/classes/sessions/${sessionId}/book`, { method: 'POST', token, body: { memberId: b } });
  assert.equal(b2.data.booking.status, 'waitlist');
  assert.equal((await call(`/api/classes/sessions/${sessionId}/book`, { method: 'POST', token, body: { memberId: a } })).status, 409);
  const cancel = await call(`/api/classes/bookings/${b1.data.booking.id}`, { method: 'DELETE', token });
  assert.equal(cancel.data.promoted.member_id, b);
  const att = await call(`/api/classes/bookings/${b2.data.booking.id}/attendance`, { method: 'POST', token, body: { status: 'no_show' } });
  assert.equal(att.data.booking.status, 'no_show');
});
test('booking window rejects far-future session', async () => {
  const s = await call('/api/classes/sessions', {
    method: 'POST', token,
    body: { name: 'حصة بعيدة', date: addDays(todayISO(), 30), startTime: '18:00', capacity: 5 },
  });
  const r = await call(`/api/classes/sessions/${s.data.session.id}/book`, { method: 'POST', token, body: { memberId } });
  assert.equal(r.status, 400);
});
test('templates generate sessions idempotently', async () => {
  const t = await call('/api/classes/templates', { method: 'POST', token, body: { name: 'قالب اختبار', weekday: new Date().getUTCDay(), startTime: '20:00', capacity: 5 } });
  assert.equal(t.status, 201);
  const g1 = await call(`/api/classes/templates/${t.data.template.id}/generate`, { method: 'POST', token, body: { weeks: 2 } });
  assert.ok(g1.data.created >= 1);
  const g2 = await call(`/api/classes/templates/${t.data.template.id}/generate`, { method: 'POST', token, body: { weeks: 2 } });
  assert.equal(g2.data.created, 0);
});
test('trainer commission report', async () => {
  const month = todayISO().slice(0, 7);
  const r = await call(`/api/reports/trainers?month=${month}`, { token });
  assert.equal(r.status, 200); assert.equal(r.data.trainers.length, 3);
  assert.ok(r.data.trainers.every((t: any) => t.commissionMinor >= 0));
});
test('member detail: metrics, BMI, trend, card QR', async () => {
  await call(`/api/members/${memberId}/metrics`, { method: 'POST', token, body: { weightKg: 90, measuredOn: addDays(todayISO(), -30) } });
  const m2 = await call(`/api/members/${memberId}/metrics`, { method: 'POST', token, body: { weightKg: 86 } });
  assert.equal(m2.data.metric.bmi.category, 'وزن زائد');
  const detail = await call(`/api/members/${memberId}`, { token });
  assert.equal(detail.data.trend.changeKg, -4);
  assert.ok(detail.data.member.streaks.totalVisits >= 1);
  const card = await call(`/api/members/${memberId}/card`, { token });
  assert.ok(String(card.data.qr).startsWith('data:image/png'));
  assert.equal(card.data.member.code, memberCode);
});
test('CSV reports carry UTF-8 BOM bytes', async () => {
  for (const name of ['members', 'payments', 'attendance']) {
    const res = await fetch(`${base}/api/reports/${name}.csv`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.match(res.headers.get('content-type') ?? '', /text\/csv/);
  }
});
test('portal: own data only, generic errors, book/cancel', async () => {
  const ok = await call('/api/portal/nadi-demo/login', { method: 'POST', body: { phone: '0599111001', code: 'ND-DEMO01' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.member.name, 'أحمد الخطيب');
  assert.ok(ok.data.membership);
  assert.ok(!JSON.stringify(ok.data).includes('سارة الخطيب'));
  const badCode = await call('/api/portal/nadi-demo/login', { method: 'POST', body: { phone: '0599111001', code: 'ND-WRONG1' } });
  const badPhone = await call('/api/portal/nadi-demo/login', { method: 'POST', body: { phone: '0599000000', code: 'ND-DEMO01' } });
  const badGym = await call('/api/portal/no-such-gym/login', { method: 'POST', body: { phone: '0599111001', code: 'ND-DEMO01' } });
  assert.equal(badCode.status, 401);
  assert.equal(badCode.data.error, badPhone.data.error);
  assert.equal(badCode.data.error, badGym.data.error);
  const session = ok.data.sessions.find((s: any) => !s.myBooking && s.booked < s.capacity);
  assert.ok(session, 'expected a bookable upcoming session');
  const booked = await call('/api/portal/nadi-demo/book', { method: 'POST', body: { phone: '0599111001', code: 'ND-DEMO01', sessionId: session.id } });
  assert.equal(booked.status, 201); assert.equal(booked.data.booking.status, 'booked');
  const cancelled = await call('/api/portal/nadi-demo/cancel', { method: 'POST', body: { phone: '0599111001', code: 'ND-DEMO01', sessionId: session.id } });
  assert.equal(cancelled.status, 200);
});
test('gym isolation: second gym cannot see first gym data', async () => {
  const reg = await call('/api/auth/register', {
    method: 'POST',
    body: { gymName: 'نادي آخر', slug: 'other-gym', name: 'مدير آخر', email: 'other@nadi.app', password: 'password123' },
  });
  assert.equal(reg.status, 201);
  const t2 = reg.data.token;
  assert.equal((await call('/api/members', { token: t2 })).data.members.length, 0);
  assert.equal((await call(`/api/members/${memberId}`, { token: t2 })).status, 404);
  assert.equal((await call(`/api/members/${memberId}/card`, { token: t2 })).status, 404);
  assert.equal((await call('/api/checkin', { method: 'POST', token: t2, body: { code: memberCode } })).status, 404);
  assert.equal((await call('/api/dashboard', { token: t2 })).data.totalMembers, 0);
  assert.equal((await call('/api/auth/register', {
    method: 'POST',
    body: { gymName: 'مكرر', slug: 'nadi-demo', name: 'x', email: 'x2@nadi.app', password: 'password123' },
  })).status, 409);
});
test('renew creates new membership after current end', async () => {
  const r = await call(`/api/memberships/${membershipId}/renew`, { method: 'POST', token, body: { planId, installments: 1 } });
  assert.equal(r.status, 201);
  assert.ok(r.data.membership.start_date > todayISO());
});
test('family discount applied to second family member via API', async () => {
  const annual = (await call('/api/plans', { token })).data.plans.find((p: any) => p.name === 'سنوي');
  const members = (await call('/api/members', { token })).data.members;
  const sara = members.find((m: any) => m.code === 'ND-DEMO02');
  assert.equal(sara.membership.discount_minor, Math.round(annual.price_minor * 0.15));
});
test('notifications are log-only and audit recorded', async () => {
  const n = await call('/api/notifications', { token });
  assert.ok(n.data.notifications.length >= 1);
  assert.ok(n.data.notifications.every((x: any) => x.channel === 'log' && x.status === 'logged'));
  const a = await call('/api/audit', { token });
  assert.ok(a.data.audit.length >= 1);
});
test('settings update validates slug', async () => {
  assert.equal((await call('/api/gym', { method: 'PATCH', token, body: { slug: 'Bad Slug!' } })).status, 400);
  const ok = await call('/api/gym', { method: 'PATCH', token, body: { graceDays: 10 } });
  assert.equal(ok.data.gym.graceDays, 10);
  await call('/api/gym', { method: 'PATCH', token, body: { graceDays: 7 } });
});
