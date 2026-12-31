import { createApp } from './app.js';
import { openDb } from './db.js';
import { seedDemo } from './seed.js';

const port = Number(process.env.PORT || 4000);
const dbPath = process.env.DB_PATH || 'data/nadi.db';
const db = openDb(dbPath);
if (process.env.SEED_DEMO !== '0') {
  if (seedDemo(db)) console.log('Seeded fictional demo gym «نادي الطاقة» at /member/nadi-demo (demo@nadi.app / demo1234)');
}
createApp(db).listen(port, () => console.log(`Nadi listening on http://localhost:${port}`));
