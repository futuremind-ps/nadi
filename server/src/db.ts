import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;

// Every tenant-owned table carries gym_id and every query in app.ts is scoped by it.
const MIGRATIONS: string[] = [`
CREATE TABLE gyms (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT 'ILS',
  grace_days INTEGER NOT NULL DEFAULT 7, max_freeze_days INTEGER NOT NULL DEFAULT 30,
  min_freeze_days INTEGER NOT NULL DEFAULT 3, booking_open_days INTEGER NOT NULL DEFAULT 7,
  booking_close_hours INTEGER NOT NULL DEFAULT 2, family_discount_pct INTEGER NOT NULL DEFAULT 15,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  name TEXT NOT NULL, duration_months INTEGER NOT NULL DEFAULT 1,
  price_minor INTEGER NOT NULL DEFAULT 0, joining_fee_minor INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  search_key TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  name TEXT NOT NULL, phone TEXT NOT NULL, code TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '', birth_date TEXT, height_cm REAL,
  family_id TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  search_key TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (gym_id, phone), UNIQUE (gym_id, code)
);
CREATE TABLE memberships (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  member_id INTEGER NOT NULL REFERENCES members(id), plan_id INTEGER REFERENCES plans(id),
  plan_name TEXT NOT NULL DEFAULT '', duration_months INTEGER NOT NULL DEFAULT 1,
  start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  frozen_from TEXT, frozen_until TEXT, freeze_days_used INTEGER NOT NULL DEFAULT 0,
  price_minor INTEGER NOT NULL DEFAULT 0, discount_minor INTEGER NOT NULL DEFAULT 0,
  joining_fee_minor INTEGER NOT NULL DEFAULT 0, total_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE installments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  membership_id INTEGER NOT NULL REFERENCES memberships(id), seq INTEGER NOT NULL,
  due_date TEXT NOT NULL, amount_minor INTEGER NOT NULL, paid_minor INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  membership_id INTEGER NOT NULL REFERENCES memberships(id), member_id INTEGER NOT NULL REFERENCES members(id),
  amount_minor INTEGER NOT NULL, method TEXT NOT NULL DEFAULT 'cash',
  receipt_code TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (gym_id, receipt_code)
);
CREATE TABLE trainers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', specialty TEXT NOT NULL DEFAULT '',
  commission_pct INTEGER NOT NULL DEFAULT 0, per_attendee_minor INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, search_key TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE class_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  trainer_id INTEGER REFERENCES trainers(id), name TEXT NOT NULL,
  weekday INTEGER NOT NULL DEFAULT 1, start_time TEXT NOT NULL DEFAULT '18:00',
  duration_min INTEGER NOT NULL DEFAULT 60, capacity INTEGER NOT NULL DEFAULT 15,
  price_minor INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE class_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  template_id INTEGER REFERENCES class_templates(id), trainer_id INTEGER REFERENCES trainers(id),
  name TEXT NOT NULL, date TEXT NOT NULL, start_time TEXT NOT NULL DEFAULT '18:00',
  duration_min INTEGER NOT NULL DEFAULT 60, capacity INTEGER NOT NULL DEFAULT 15,
  price_minor INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'scheduled',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  session_id INTEGER NOT NULL REFERENCES class_sessions(id), member_id INTEGER NOT NULL REFERENCES members(id),
  status TEXT NOT NULL DEFAULT 'booked', created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (gym_id, session_id, member_id)
);
CREATE TABLE checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  member_id INTEGER NOT NULL REFERENCES members(id), membership_id INTEGER REFERENCES memberships(id),
  method TEXT NOT NULL DEFAULT 'code', note TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  member_id INTEGER NOT NULL REFERENCES members(id), measured_on TEXT NOT NULL,
  weight_kg REAL NOT NULL, height_cm REAL, note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL REFERENCES gyms(id),
  channel TEXT NOT NULL DEFAULT 'log', recipient TEXT NOT NULL DEFAULT '',
  template TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'logged', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, gym_id INTEGER NOT NULL, user_id INTEGER,
  action TEXT NOT NULL, entity TEXT NOT NULL DEFAULT '', entity_id INTEGER,
  detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_members_gym ON members(gym_id);
CREATE INDEX idx_memberships_gym ON memberships(gym_id, member_id, end_date);
CREATE INDEX idx_installments_gym ON installments(gym_id, membership_id, due_date);
CREATE INDEX idx_sessions_gym ON class_sessions(gym_id, date);
CREATE INDEX idx_bookings_gym ON bookings(gym_id, session_id, status);
CREATE INDEX idx_checkins_gym ON checkins(gym_id, checked_at);
`];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))");
  const row = db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations').get() as { v: number };
  MIGRATIONS.forEach((sql, i) => {
    const version = i + 1;
    if (version > row.v) {
      db.exec('BEGIN');
      try { db.exec(sql); db.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(version); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  });
  return db;
}
