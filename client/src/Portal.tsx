import { useState, type FormEvent } from 'react';
import { money, type Any } from './api';
import { Badge, Empty, Field, Stat, useToast } from './ui';

async function portalCall(slug: string, action: string, body: Any): Promise<Any> {
  const res = await fetch(`/api/portal/${slug}/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ غير متوقع');
  return data;
}

export default function Portal({ slug }: { slug: string }) {
  const toast = useToast();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [data, setData] = useState<Any>(null);
  const [busy, setBusy] = useState(false);

  const creds = { phone, code };
  const login = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { setData(await portalCall(slug, 'login', creds)); }
    catch (err) { toast((err as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  const act = async (action: 'book' | 'cancel', sessionId: number) => {
    setBusy(true);
    try {
      const r = await portalCall(slug, action, { ...creds, sessionId });
      setData(r);
      toast(action === 'book' ? (r.booking?.status === 'waitlist' ? 'أُضفت إلى قائمة الانتظار' : 'تم الحجز بنجاح') : 'أُلغي الحجز');
    } catch (err) { toast((err as Error).message, 'err'); }
    finally { setBusy(false); }
  };

  if (!data) return (
    <div className="auth-wrap">
      <div className="brand" style={{ textAlign: 'center' }}>نادي<small>بوابة العضو</small></div>
      <form className="card" onSubmit={login} style={{ display: 'grid', gap: '.9rem' }}>
        <h2>دخول العضو</h2>
        <p className="muted">أدخل رقم هاتفك وكود العضو المطبوع على بطاقتك لعرض اشتراكك وحجز الحصص.</p>
        <Field label="رقم الهاتف"><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0599…" required dir="ltr" /></Field>
        <Field label="كود العضو"><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ND-XXXXXX" required dir="ltr" /></Field>
        <button className="btn" disabled={busy}>{busy ? 'جارٍ الدخول…' : 'دخول'}</button>
      </form>
    </div>
  );

  const ms = data.membership;
  return (
    <div className="portal-wrap">
      <div className="page-head">
        <div><div className="brand">{data.gym.name}</div><div className="muted">أهلًا {data.member.name} · {data.member.code}</div></div>
        <button className="btn ghost" onClick={() => setData(null)}>خروج</button>
      </div>
      <div className="grid" style={{ marginBottom: '1rem' }}>
        <Stat label="حالة الاشتراك" value={ms ? <Badge status={ms.status} /> : '—'} hint={ms ? `${ms.plan_name} · حتى ${ms.end_date}` : 'لا يوجد اشتراك'} />
        <Stat label="الأيام المتبقية" value={ms ? Math.max(0, ms.daysLeft) : 0} hint={ms && ms.balanceMinor > 0 ? `المستحق: ${money(ms.balanceMinor, data.gym.currency)}` : 'لا مستحقات'} />
        <Stat label="سلسلة الحضور" value={`${data.streaks.currentWeeks} أسابيع`} hint={`زيارات هذا الشهر: ${data.streaks.visitsThisMonth}`} />
        <Stat label="آخر زيارة" value={data.streaks.lastVisit ?? '—'} />
      </div>
      <h2 style={{ margin: '1rem 0' }}>الحصص القادمة</h2>
      {data.sessions.length === 0 ? <Empty text="لا حصص قادمة حاليًا" /> : (
        <div className="grid">
          {data.sessions.map((s: Any) => (
            <div className="card" key={s.id}>
              <h3>{s.name}</h3>
              <p className="muted">{s.date} · {s.start_time} · {s.duration_min} دقيقة{s.trainerName ? ` · ${s.trainerName}` : ''}</p>
              <div className="progress"><div style={{ width: `${s.occupancyPct}%` }} /></div>
              <p className="muted">{s.booked}/{s.capacity} محجوز{s.waitlisted ? ` · ${s.waitlisted} انتظار` : ''}{s.price_minor ? ` · ${money(s.price_minor, data.gym.currency)}` : ''}</p>
              {s.myBooking
                ? <div className="row-actions"><Badge status={s.myBooking} /><button className="btn danger small" disabled={busy} onClick={() => act('cancel', s.id)}>إلغاء الحجز</button></div>
                : <button className="btn small" disabled={busy} onClick={() => act('book', s.id)}>{s.booked >= s.capacity ? 'انضم لقائمة الانتظار' : 'احجز مكانك'}</button>}
            </div>
          ))}
        </div>
      )}
      <h2 style={{ margin: '1.4rem 0 .8rem' }}>حضوري الأخير</h2>
      {data.checkins.length === 0 ? <Empty text="لا زيارات مسجلة بعد" /> : (
        <div className="table-wrap"><table><tbody>
          {data.checkins.map((c: Any, i: number) => <tr key={i}><td dir="ltr">{String(c.checked_at).slice(0, 16)}</td><td className="muted">{c.method}</td></tr>)}
        </tbody></table></div>
      )}
    </div>
  );
}
