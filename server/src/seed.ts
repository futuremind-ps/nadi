import type { Db } from './db.js';
import { hashPassword } from './auth.js';
import { addDays, addMonthsClamped, installmentSchedule, normalizePhone, priceMembership, searchKey, todayISO } from './domain.js';

/**
 * Fictional demo data — every name, phone and amount below is invented for
 * demonstration. Idempotent: only seeds an empty database.
 */
export function seedDemo(db: Db): boolean {
  const existing = db.prepare('SELECT COUNT(*) AS c FROM gyms').get() as { c: number };
  if (existing.c > 0) return false;
  const today = todayISO();
  const run = (sql: string, ...p: unknown[]) => db.prepare(sql).run(...(p as never[]));

  const gymId = Number(run(`INSERT INTO gyms (name, slug, city, currency, grace_days, max_freeze_days,
    min_freeze_days, booking_open_days, booking_close_hours, family_discount_pct)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, 'نادي الطاقة', 'nadi-demo', 'رام الله', 'ILS', 7, 30, 3, 7, 2, 15).lastInsertRowid);
  run('INSERT INTO users (gym_id, name, email, password_hash) VALUES (?,?,?,?)',
    gymId, 'مدير النادي', 'demo@nadi.app', hashPassword('demo1234'));

  const plans: Record<string, number> = {};
  const planDefs: [string, string, number, number, number, string][] = [
    ['monthly', 'شهري', 1, 15000, 5000, 'دخول كامل لشهر واحد'],
    ['quarter', 'ربع سنوي', 3, 39000, 5000, 'ثلاثة أشهر بسعر أفضل'],
    ['annual', 'سنوي', 12, 120000, 0, 'سنة كاملة — بدون رسوم انتساب'],
    ['student', 'طالب', 1, 10000, 2500, 'سعر خاص للطلاب مع إثبات جامعي'],
  ];
  for (const [key, name, months, price, fee, desc] of planDefs)
    plans[key] = Number(run(`INSERT INTO plans (gym_id, name, duration_months, price_minor, joining_fee_minor, description, search_key)
      VALUES (?,?,?,?,?,?,?)`, gymId, name, months, price, fee, desc, searchKey(name, desc)).lastInsertRowid);
  const planByKey = Object.fromEntries(planDefs.map(([k, name, months, price, fee]) => [k, { name, months, price, fee }]));

  const trainers: Record<string, number> = {};
  const trainerDefs: [string, string, string, string, number, number][] = [
    ['sami', 'سامي النجار', '0599000111', 'حديد وقوة', 10, 0],
    ['lina', 'لينا حداد', '0599000222', 'يوغا وبيلاتس', 0, 500],
    ['omar', 'عمر الشريف', '0599000333', 'كارديو وHIIT', 15, 0],
  ];
  for (const [key, name, phone, spec, pct, per] of trainerDefs)
    trainers[key] = Number(run(`INSERT INTO trainers (gym_id, name, phone, specialty, commission_pct, per_attendee_minor, search_key)
      VALUES (?,?,?,?,?,?,?)`, gymId, name, normalizePhone(phone), spec, pct, per, searchKey(name, spec)).lastInsertRowid);

  // [name, phone, code, plan, startOffsetDays, installments, paidInstallments, familyId, height]
  const memberDefs: [string, string, string, string, number, number, number, string, number][] = [
    ['أحمد الخطيب', '0599111001', 'ND-DEMO01', 'annual', -60, 4, 2, 'khatib', 178],
    ['سارة الخطيب', '0599111002', 'ND-DEMO02', 'annual', -60, 4, 1, 'khatib', 165],
    ['يوسف عودة', '0599111003', 'ND-DEMO03', 'quarter', -80, 3, 3, '', 182],
    ['مريم زيدان', '0599111004', 'ND-DEMO04', 'monthly', -25, 1, 1, '', 160],
    ['خالد منصور', '0599111005', 'ND-DEMO05', 'monthly', -40, 1, 0, '', 175], // grace/expired soon
    ['نور الدين حسن', '0599111006', 'ND-DEMO06', 'quarter', -120, 3, 2, '', 170], // expired
    ['ريم الشامي', '0599111007', 'ND-DEMO07', 'student', -10, 1, 1, '', 158],
    ['طارق أبو عيشة', '0599111008', 'ND-DEMO08', 'annual', -30, 6, 1, '', 185], // frozen below
    ['هبة القاضي', '0599111009', 'ND-DEMO09', 'monthly', -5, 2, 0, '', 168], // overdue-ish
    ['كريم ناصر', '0599111010', 'ND-DEMO10', 'quarter', -15, 3, 1, '', 176],
  ];
  const memberIds: number[] = [];
  const membershipIds: number[] = [];
  memberDefs.forEach(([name, phone, code, planKey, offset, instCount, paidCount, familyId, height], idx) => {
    const mid = Number(run(`INSERT INTO members (gym_id, name, phone, code, height_cm, family_id, search_key)
      VALUES (?,?,?,?,?,?,?)`, gymId, name, normalizePhone(phone), code, height, familyId,
      searchKey(name, normalizePhone(phone), code)).lastInsertRowid);
    memberIds.push(mid);
    const plan = planByKey[planKey];
    const start = addDays(today, offset);
    const familyIndex = familyId && idx > 0 && memberDefs.slice(0, idx).some((m) => m[7] === familyId) ? 1 : 0;
    const price = priceMembership(plan.price, plan.fee, familyIndex, 15);
    const end = addDays(addMonthsClamped(start, plan.months), -1);
    const msId = Number(run(`INSERT INTO memberships (gym_id, member_id, plan_id, plan_name, duration_months,
      start_date, end_date, price_minor, discount_minor, joining_fee_minor, total_minor)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, gymId, mid, plans[planKey], plan.name, plan.months, start, end,
      price.priceMinor, price.discountMinor, price.joiningFeeMinor, price.totalMinor).lastInsertRowid);
    membershipIds.push(msId);
    installmentSchedule(price.totalMinor, instCount, start).forEach((inst, i) => {
      const paid = i < paidCount ? inst.amountMinor : 0;
      run('INSERT INTO installments (gym_id, membership_id, seq, due_date, amount_minor, paid_minor) VALUES (?,?,?,?,?,?)',
        gymId, msId, inst.seq, inst.dueDate, inst.amountMinor, paid);
      if (paid > 0)
        run(`INSERT INTO payments (gym_id, membership_id, member_id, amount_minor, method, receipt_code, paid_at)
          VALUES (?,?,?,?,?,?,?)`, gymId, msId, mid, paid, i % 2 ? 'card' : 'cash',
          `RC-DEMO-${idx + 1}${i + 1}`, `${inst.dueDate} 10:00:00`);
    });
  });
  // Freeze طارق for 10 days starting today (expiry extends accordingly).
  run(`UPDATE memberships SET frozen_from=?, frozen_until=?, end_date=date(end_date, '+10 days'), freeze_days_used=10
    WHERE gym_id=? AND id=?`, today, addDays(today, 9), gymId, membershipIds[7]);

  // Class templates + sessions (past for commission/attendance, upcoming for booking)
  const templateDefs: [string, string, number, string, number, number][] = [
    ['حديد صباحي', 'sami', 1, '07:00', 60, 12],
    ['يوغا مسائية', 'lina', 2, '18:30', 75, 10],
    ['HIIT مكثف', 'omar', 3, '19:00', 45, 8],
    ['بيلاتس', 'lina', 4, '17:00', 60, 10],
  ];
  const templateIds = templateDefs.map(([name, trainer, weekday, time, dur, cap]) =>
    Number(run(`INSERT INTO class_templates (gym_id, trainer_id, name, weekday, start_time, duration_min, capacity, price_minor)
      VALUES (?,?,?,?,?,?,?,?)`, gymId, trainers[trainer], name, weekday, time, dur, cap, 3000).lastInsertRowid));
  const sessionIds: number[] = [];
  for (let offset = -14; offset <= 6; offset++) {
    const date = addDays(today, offset);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    templateDefs.forEach(([name, trainer, wd, time, dur, cap], ti) => {
      if (wd !== weekday) return;
      const sid = Number(run(`INSERT INTO class_sessions (gym_id, template_id, trainer_id, name, date, start_time,
        duration_min, capacity, price_minor, status) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        gymId, templateIds[ti], trainers[trainer], name, date, time, dur, cap, 3000,
        offset < 0 ? 'done' : 'scheduled').lastInsertRowid);
      sessionIds.push(sid);
      // Bookings: past = attended/no_show mix; upcoming = booked (+waitlist on a small class)
      const pool = [0, 1, 2, 3, 6, 9];
      pool.forEach((mi, bi) => {
        const status = offset < 0 ? (bi === 4 ? 'no_show' : 'attended') : 'booked';
        run('INSERT OR IGNORE INTO bookings (gym_id, session_id, member_id, status) VALUES (?,?,?,?)',
          gymId, sid, memberIds[mi], status);
      });
    });
  }
  // One deliberately full upcoming session with a waitlist (capacity 2).
  const fullId = Number(run(`INSERT INTO class_sessions (gym_id, trainer_id, name, date, start_time, duration_min, capacity, price_minor)
    VALUES (?,?,?,?,?,?,?,?)`, gymId, trainers.lina, 'يوغا خاصة (مجموعة صغيرة)', addDays(today, 2), '18:30', 60, 2, 5000).lastInsertRowid);
  [[0, 'booked'], [1, 'booked'], [3, 'waitlist'], [6, 'waitlist']].forEach(([mi, status]) =>
    run('INSERT INTO bookings (gym_id, session_id, member_id, status) VALUES (?,?,?,?)', gymId, fullId, memberIds[mi as number], status));

  // Check-in history: regulars several times a week, others fading (churn signal).
  const patterns: Record<number, number[]> = {
    0: [0, 1, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19, 21],
    1: [0, 2, 4, 7, 9, 11, 14, 16, 18, 21],
    2: [1, 4, 8, 11, 15, 18],
    3: [0, 3, 6, 10, 13, 17, 20],
    4: [35, 38, 42],
    6: [0, 2, 5, 9],
    8: [20, 27],
    9: [1, 5, 8, 12],
  };
  for (const [mi, offsets] of Object.entries(patterns))
    for (const off of offsets)
      run(`INSERT INTO checkins (gym_id, member_id, membership_id, method, checked_at) VALUES (?,?,?,?,?)`,
        gymId, memberIds[Number(mi)], membershipIds[Number(mi)], 'code', `${addDays(today, -off)} 17:30:00`);

  // Body metrics trend for a few members.
  const metricDefs: [number, number, number][] = [
    [0, -60, 92], [0, -30, 89.5], [0, -2, 87],
    [1, -60, 68], [1, -30, 66.5], [1, -3, 65],
    [3, -25, 74], [3, -1, 72.5],
  ];
  for (const [mi, off, weight] of metricDefs)
    run('INSERT INTO metrics (gym_id, member_id, measured_on, weight_kg, height_cm) VALUES (?,?,?,?,?)',
      gymId, memberIds[mi], addDays(today, off), weight, memberDefs[mi][8]);

  run(`INSERT INTO notifications (gym_id, channel, recipient, template, body, status) VALUES (?,?,?,?,?,?)`,
    gymId, 'log', normalizePhone('0599111004'), 'expiry_reminder',
    'مرحبًا مريم زيدان، اشتراكك ينتهي قريبًا — جدّدي من بوابة العضو أو عند الاستقبال. (بيانات تجريبية خيالية)', 'logged');
  run('INSERT INTO audit_log (gym_id, action, entity, detail) VALUES (?,?,?,?)',
    gymId, 'seed.demo', 'gym', 'بيانات تجريبية خيالية بالكامل');
  return true;
}
