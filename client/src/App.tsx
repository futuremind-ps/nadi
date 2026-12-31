import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, downloadCsv, getToken, money, setToken, toMinor, WEEKDAYS, type Any } from './api';
import { Badge, Empty, ErrorState, Field, Modal, Spinner, Stat, ToastProvider, useToast } from './ui';
import Portal from './Portal';

function useLoad<T = Any>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let live = true; setError('');
    api<T>(path).then((d) => live && setData(d)).catch((e: Error) => live && setError(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);
  return { data, error, reload, loading: !data && !error };
}
const errToast = (toast: (t: string, k?: 'ok' | 'err') => void) => (e: unknown) => toast((e as Error).message, 'err');

const FEATURES: [string, string, string][] = [
  ['🎫', 'اشتراكات ذكية', 'باقات شهرية وسنوية، تجميد يمدّد الانتهاء، فترة سماح، خصم عائلي، وأقساط بمواعيد دقيقة.'],
  ['📷', 'دخول بلا طابور', 'بطاقة عضو بـQR: مسح واحد عند الاستقبال يتحقق من الاشتراك ويسجّل الحضور فورًا.'],
  ['🏋️', 'حصص وقوائم انتظار', 'جداول أسبوعية متكررة، سعة قصوى، وحجز يفتح ويغلق تلقائيًا — والانتظار يُرقّى عند الإلغاء.'],
  ['📱', 'بوابة عضو', 'العضو يرى اشتراكه ويحجز حصصه من هاتفه برقم الهاتف وكود العضوية — بدون حسابات وكلمات مرور.'],
  ['📉', 'تنبيه التسرب', 'درجة مخاطر لكل عضو من الغياب وقرب الانتهاء والتأخر بالدفع، قبل أن يختفي بصمت.'],
  ['💰', 'إيراد واضح', 'MRR، المحصّل مقابل المستحق، المتأخرات، وعمولات المدرّبين — وتقارير CSV بالعربية.'],
];

function Landing({ go }: { go: (v: 'login' | 'register') => void }) {
  return (
    <div className="hero">
      <div className="brand">نادي · Nadi</div>
      <h1>ناديك يُدار <span>بالعربية</span>،<br />بدون فوضى الاستقبال</h1>
      <p>اشتراكات وحصص وتسجيل دخول وأقساط وعمولات مدرّبين — نظام واحد عربي أولًا (RTL) مصمم لواقع النوادي والجيم في فلسطين والمنطقة: نقدًا، بالهاتف، وببطاقة QR.</p>
      <div className="actions">
        <button className="btn" onClick={() => go('register')}>أنشئ ناديك مجانًا</button>
        <button className="btn ghost" onClick={() => go('login')}>تسجيل الدخول</button>
        <a className="btn ghost" href="/member/nadi-demo">جرّب بوابة العضو التجريبية</a>
      </div>
      <div className="grid">
        {FEATURES.map(([icon, title, text]) => (
          <div className="card feature" key={title}><div className="icon">{icon}</div><h3>{title}</h3><p className="muted">{text}</p></div>
        ))}
      </div>
      <p className="muted" style={{ marginTop: '2.5rem' }}>FutureMind Technologies · مشروع مفتوح المصدر (MIT) · بيانات العرض خيالية بالكامل</p>
    </div>
  );
}

function AuthForm({ mode, go, onDone }: { mode: 'login' | 'register'; go: (v: 'landing' | 'login' | 'register') => void; onDone: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ gymName: '', slug: '', city: '', name: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api(`/api/auth/${mode}`, { method: 'POST', body: form });
      setToken(r.token); toast(mode === 'register' ? 'أهلًا بك في نادي!' : 'مرحبًا بعودتك'); onDone();
    } catch (err) { errToast(toast)(err); } finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap">
      <button className="btn ghost small" onClick={() => go('landing')}>→ الرئيسية</button>
      <form className="card" onSubmit={submit} style={{ display: 'grid', gap: '.9rem', marginTop: '1rem' }}>
        <h2>{mode === 'register' ? 'إنشاء حساب نادٍ جديد' : 'تسجيل الدخول'}</h2>
        {mode === 'register' && <>
          <Field label="اسم النادي"><input value={form.gymName} onChange={set('gymName')} required placeholder="نادي الطاقة" /></Field>
          <Field label="رابط النادي (إنجليزي)"><input value={form.slug} onChange={set('slug')} required dir="ltr" placeholder="my-gym" /></Field>
          <div className="form-grid">
            <Field label="المدينة"><input value={form.city} onChange={set('city')} /></Field>
            <Field label="اسمك"><input value={form.name} onChange={set('name')} required /></Field>
          </div>
        </>}
        <Field label="البريد الإلكتروني"><input type="email" value={form.email} onChange={set('email')} required dir="ltr" placeholder="you@gym.ps" /></Field>
        <Field label="كلمة المرور"><input type="password" value={form.password} onChange={set('password')} required dir="ltr" /></Field>
        <button className="btn" disabled={busy}>{busy ? 'جارٍ…' : mode === 'register' ? 'إنشاء النادي' : 'دخول'}</button>
        {mode === 'login'
          ? <p className="muted">حساب تجريبي خيالي: <span dir="ltr">demo@nadi.app / demo1234</span> · لا حساب بعد؟ <a href="#" onClick={(e) => { e.preventDefault(); go('register'); }}>أنشئ ناديك</a></p>
          : <p className="muted">لديك حساب؟ <a href="#" onClick={(e) => { e.preventDefault(); go('login'); }}>سجّل الدخول</a></p>}
      </form>
    </div>
  );
}

type Page = 'dashboard' | 'members' | 'plans' | 'classes' | 'checkin' | 'trainers' | 'reports' | 'settings';
const NAV: [Page, string][] = [
  ['dashboard', '🏠 لوحة التحكم'], ['checkin', '📷 مكتب الدخول'], ['members', '👥 الأعضاء'],
  ['plans', '🎫 الباقات'], ['classes', '🏋️ الحصص'], ['trainers', '🧑‍🏫 المدرّبون'],
  ['reports', '📊 التقارير'], ['settings', '⚙️ الإعدادات'],
];

export default function App() {
  return <ToastProvider><Root /></ToastProvider>;
}

function Root() {
  const portalMatch = window.location.pathname.match(/^\/member\/([^/]+)/);
  const [view, setView] = useState<'landing' | 'login' | 'register'>('landing');
  const [authed, setAuthed] = useState(Boolean(getToken()));
  const [page, setPage] = useState<Page>('dashboard');
  const [memberId, setMemberId] = useState<number | null>(null);
  const me = useLoad(authed ? '/api/me' : '/api/health', [authed]);
  if (portalMatch) return <Portal slug={decodeURIComponent(portalMatch[1])} />;
  if (!authed) return view === 'landing'
    ? <Landing go={setView} />
    : <AuthForm mode={view} go={setView} onDone={() => setAuthed(true)} />;
  if (me.loading) return <Spinner />;
  if (me.error || !me.data?.gym) {
    return <div className="auth-wrap"><ErrorState text="انتهت الجلسة — سجّل الدخول مجددًا" />
      <button className="btn" onClick={() => { setToken(''); setAuthed(false); setView('login'); }}>تسجيل الدخول</button></div>;
  }
  const gym = me.data.gym;
  const openMember = (id: number) => { setMemberId(id); setPage('members'); };
  const pages: Record<Page, ReactNode> = {
    dashboard: <Dashboard gym={gym} openMember={openMember} go={setPage} />,
    members: memberId
      ? <MemberDetail id={memberId} gym={gym} back={() => setMemberId(null)} />
      : <Members gym={gym} openMember={openMember} />,
    plans: <Plans gym={gym} />,
    classes: <Classes gym={gym} />,
    checkin: <Checkin gym={gym} openMember={openMember} />,
    trainers: <Trainers gym={gym} />,
    reports: <Reports gym={gym} />,
    settings: <Settings gym={gym} reloadMe={me.reload} />,
  };
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">نادي<small>{gym.name} · /member/{gym.slug}</small></div>
        {NAV.map(([key, label]) => (
          <button key={key} className={`nav-btn ${page === key ? 'active' : ''}`}
            onClick={() => { setPage(key); if (key !== 'members') setMemberId(null); }}>{label}</button>
        ))}
        <div className="spacer" style={{ flex: 1 }} />
        <button className="nav-btn" onClick={async () => { await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => undefined); setToken(''); setAuthed(false); }}>
          🚪 <span className="logout-label">تسجيل الخروج</span>
        </button>
      </aside>
      <main className="main">{pages[page]}</main>
    </div>
  );
}

function Dashboard({ gym, openMember, go }: { gym: Any; openMember: (id: number) => void; go: (p: Page) => void }) {
  const { data, error, loading, reload } = useLoad('/api/dashboard');
  if (loading) return <Spinner />;
  if (error) return <ErrorState text={error} retry={reload} />;
  const r = data.revenue;
  return (
    <>
      <div className="page-head"><h1>لوحة تحكم {gym.name}</h1>
        <button className="btn" onClick={() => go('checkin')}>📷 تسجيل دخول عضو</button></div>
      <div className="grid">
        <Stat label="أعضاء فعّالون" value={data.statusCounts.active} hint={`من أصل ${data.totalMembers} عضوًا · مجمّد ${data.statusCounts.frozen} · سماح ${data.statusCounts.grace} · منتهي ${data.statusCounts.expired}`} />
        <Stat label="دخول اليوم" value={data.checkinsToday} />
        <Stat label="الإيراد الشهري المتكرر MRR" value={money(r.mrrMinor, gym.currency)} />
        <Stat label="محصّل هذا الشهر" value={money(data.collectedThisMonth, gym.currency)} hint={`المستحق الكلي ${money(r.outstandingMinor, gym.currency)}`} />
        <Stat label="متأخرات" value={money(r.overdueMinor, gym.currency)} />
        <Stat label="ينتهي خلال 7 / 30 يومًا" value={`${r.expiring7} / ${r.expiring30}`} />
      </div>
      <div className="grid2" style={{ marginTop: '1rem' }}>
        <div className="card"><h3>⏳ ينتهي قريبًا</h3>
          {data.expiringSoon.length === 0 ? <Empty text="لا اشتراكات تنتهي قريبًا" /> : (
            <table><tbody>{data.expiringSoon.map((m: Any) => (
              <tr key={m.id}><td><a href="#" onClick={(e) => { e.preventDefault(); openMember(m.id); }}>{m.name}</a></td>
                <td><Badge status={m.membership.status} /></td><td className="muted">{m.membership.end_date} ({m.membership.daysLeft} يومًا)</td></tr>
            ))}</tbody></table>)}
        </div>
        <div className="card"><h3>📉 مخاطر تسرب</h3>
          {data.churnList.length === 0 ? <Empty text="لا أعضاء معرضين للتسرب حاليًا" /> : (
            <table><tbody>{data.churnList.map((m: Any) => (
              <tr key={m.id}><td><a href="#" onClick={(e) => { e.preventDefault(); openMember(m.id); }}>{m.name}</a></td>
                <td><span className={`badge ${m.churn.band === 'high' ? 'red' : 'amber'}`}>{m.churn.score}</span></td>
                <td className="muted">{m.churn.reasons.join(' · ')}</td></tr>
            ))}</tbody></table>)}
        </div>
      </div>
      <div className="card" style={{ marginTop: '1rem' }}><h3>🏋️ حصص اليوم</h3>
        {data.todaySessions.length === 0 ? <Empty text="لا حصص اليوم" /> : (
          <div className="grid">{data.todaySessions.map((s: Any) => (
            <div key={s.id}><strong>{s.name}</strong> <span className="muted">{s.start_time} · {s.trainerName}</span>
              <div className="progress"><div style={{ width: `${s.occupancyPct}%` }} /></div>
              <span className="muted">{s.booked}/{s.capacity} ({s.occupancyPct}٪){s.waitlisted ? ` · ${s.waitlisted} انتظار` : ''}</span></div>
          ))}</div>)}
      </div>
    </>
  );
}

function Members({ gym, openMember }: { gym: Any; openMember: (id: number) => void }) {
  const toast = useToast();
  const [q, setQ] = useState(''); const [status, setStatus] = useState('');
  const [showForm, setShowForm] = useState(false);
  const { data, error, loading, reload } = useLoad(`/api/members?q=${encodeURIComponent(q)}&status=${status}`, [q, status]);
  const [form, setForm] = useState({ name: '', phone: '', email: '', familyId: '', heightCm: '', notes: '' });
  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = await api('/api/members', { method: 'POST', body: { ...form, heightCm: form.heightCm ? Number(form.heightCm) : undefined } });
      toast(`أُضيف العضو — كوده ${r.member.code}`); setShowForm(false); reload();
    } catch (err) { errToast(toast)(err); }
  };
  return (
    <>
      <div className="page-head"><h1>الأعضاء</h1><button className="btn" onClick={() => setShowForm(true)}>+ عضو جديد</button></div>
      <div className="toolbar">
        <input placeholder="ابحث بالاسم أو الهاتف أو الكود… (بدون همزات أيضًا)" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">كل الحالات</option><option value="active">فعّال</option><option value="frozen">مجمّد</option>
          <option value="grace">فترة سماح</option><option value="expired">منتهي</option>
        </select>
      </div>
      {loading ? <Spinner /> : error ? <ErrorState text={error} retry={reload} />
        : data.members.length === 0 ? <Empty text="لا أعضاء مطابقين — أضف أول عضو" /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>العضو</th><th>الهاتف</th><th>الباقة</th><th>الحالة</th><th>الانتهاء</th><th>المستحق</th><th>آخر زيارة</th><th>تسرب</th></tr></thead>
          <tbody>{data.members.map((m: Any) => (
            <tr key={m.id}>
              <td><a href="#" onClick={(e) => { e.preventDefault(); openMember(m.id); }}>{m.name}</a><div className="muted" dir="ltr">{m.code}</div></td>
              <td dir="ltr">{m.phone}</td>
              <td>{m.membership?.plan_name ?? '—'}</td>
              <td><Badge status={m.membership?.status} /></td>
              <td>{m.membership?.end_date ?? '—'}</td>
              <td>{m.membership ? money(m.membership.balanceMinor, gym.currency) : '—'}</td>
              <td>{m.streaks.lastVisit ?? '—'}</td>
              <td><span className={`badge ${m.churn.band === 'high' ? 'red' : m.churn.band === 'medium' ? 'amber' : 'lime'}`}>{m.churn.score}</span></td>
            </tr>))}</tbody>
        </table></div>)}
      {showForm && <Modal title="عضو جديد" onClose={() => setShowForm(false)}>
        <form onSubmit={create} style={{ display: 'grid', gap: '.8rem' }}>
          <Field label="الاسم الكامل"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="form-grid">
            <Field label="الهاتف"><input required dir="ltr" placeholder="0599…" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="البريد (اختياري)"><input dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="معرّف العائلة (للخصم العائلي)"><input value={form.familyId} onChange={(e) => setForm({ ...form, familyId: e.target.value })} placeholder="مثل: عائلة-الخطيب" /></Field>
            <Field label="الطول سم"><input type="number" value={form.heightCm} onChange={(e) => setForm({ ...form, heightCm: e.target.value })} /></Field>
          </div>
          <Field label="ملاحظات"><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <button className="btn">إضافة العضو</button>
        </form></Modal>}
    </>
  );
}

function MemberDetail({ id, gym, back }: { id: number; gym: Any; back: () => void }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(`/api/members/${id}`);
  const plans = useLoad('/api/plans');
  const [modal, setModal] = useState<'' | 'membership' | 'pay' | 'freeze' | 'card' | 'receipt' | 'metric'>('');
  const [card, setCard] = useState<Any>(null); const [receipt, setReceipt] = useState<Any>(null);
  const [form, setForm] = useState({ planId: '', installments: '1', startDate: '', amount: '', method: 'cash', days: '7', weight: '' });
  if (loading) return <Spinner />;
  if (error) return <ErrorState text={error} retry={reload} />;
  const m = data.member; const current = data.memberships[0];
  const act = async (fn: () => Promise<Any>, msg: string) => {
    try { const r = await fn(); toast(msg); setModal(''); reload(); return r; }
    catch (err) { errToast(toast)(err); return null; }
  };
  return (
    <>
      <div className="page-head">
        <div><button className="btn ghost small" onClick={back}>→ الأعضاء</button>
          <h1 style={{ marginTop: '.5rem' }}>{m.name}</h1>
          <div className="muted"><span dir="ltr">{m.code}</span> · <span dir="ltr">{m.phone}</span>{m.family_id ? ` · عائلة: ${m.family_id}` : ''}</div></div>
        <div className="row-actions">
          <button className="btn ghost" onClick={async () => { setCard(await api(`/api/members/${id}/card`)); setModal('card'); }}>🪪 بطاقة QR</button>
          <button className="btn" onClick={() => setModal('membership')}>+ اشتراك / تجديد</button>
        </div>
      </div>
      <div className="grid">
        <Stat label="الحالة" value={<Badge status={current?.status} />} hint={current ? `${current.plan_name} · ${current.start_date} ← ${current.end_date}` : 'لا اشتراك'} />
        <Stat label="المستحق" value={current ? money(current.balanceMinor, gym.currency) : '—'} hint={current?.overdueMinor ? `منه متأخر ${money(current.overdueMinor, gym.currency)}` : ''} />
        <Stat label="سلسلة الحضور" value={`${m.streaks.currentWeeks} أسابيع`} hint={`الأطول ${m.streaks.longestWeeks} · هذا الشهر ${m.streaks.visitsThisMonth} زيارة`} />
        <Stat label="مخاطر التسرب" value={m.churn.score} hint={m.churn.reasons.join(' · ') || 'لا مؤشرات خطر'} />
      </div>

      <div className="card" style={{ marginTop: '1rem' }}><h3>الاشتراكات والأقساط</h3>
        {data.memberships.length === 0 ? <Empty text="لا اشتراكات بعد" /> : data.memberships.map((ms: Any) => (
          <div key={ms.id} style={{ borderBottom: '1px solid var(--line)', padding: '.7rem 0' }}>
            <div className="row-actions" style={{ justifyContent: 'space-between' }}>
              <span><strong>{ms.plan_name}</strong> <Badge status={ms.status} /> <span className="muted">{ms.start_date} ← {ms.end_date}
                {ms.discount_minor ? ` · خصم عائلي ${money(ms.discount_minor, gym.currency)}` : ''} · الإجمالي {money(ms.total_minor, gym.currency)}</span></span>
              <span className="row-actions">
                {ms.balanceMinor > 0 && <button className="btn small" onClick={() => { setForm({ ...form, amount: String(ms.balanceMinor / 100) }); setModal('pay'); }}>💵 دفعة</button>}
                {ms.status === 'active' && <button className="btn ghost small" onClick={() => setModal('freeze')}>❄️ تجميد</button>}
                {ms.status === 'frozen' && <button className="btn ghost small" onClick={() => act(() => api(`/api/memberships/${ms.id}/unfreeze`, { method: 'POST', body: {} }), 'أُلغي التجميد')}>إلغاء التجميد</button>}
              </span>
            </div>
            <table><tbody>{ms.installments.map((i: Any) => (
              <tr key={i.id}><td>قسط {i.seq}</td><td>{i.due_date}</td><td>{money(i.amount_minor, gym.currency)}</td>
                <td className="muted">مدفوع {money(i.paid_minor, gym.currency)}</td><td><Badge status={i.status} /></td></tr>
            ))}</tbody></table>
          </div>))}
      </div>

      <div className="grid2" style={{ marginTop: '1rem' }}>
        <div className="card"><h3>المدفوعات</h3>
          {data.payments.length === 0 ? <Empty text="لا مدفوعات" /> : <table><tbody>
            {data.payments.map((p: Any) => <tr key={p.id}><td>{String(p.paid_at).slice(0, 10)}</td>
              <td>{money(p.amount_minor, gym.currency)}</td><td className="muted">{p.method} · {p.receipt_code}</td>
              <td><button className="btn ghost small" onClick={async () => { setReceipt(await api(`/api/payments/${p.id}/receipt`)); setModal('receipt'); }}>إيصال</button></td></tr>)}
          </tbody></table>}
        </div>
        <div className="card"><h3>القياسات وBMI</h3>
          <p className="muted">الاتجاه: {data.trend.direction === 'down' ? 'نزول' : data.trend.direction === 'up' ? 'صعود' : data.trend.direction === 'stable' ? 'ثابت' : '—'}
            {data.trend.changeKg ? ` (${data.trend.changeKg} كغم)` : ''}</p>
          {data.metrics.length === 0 ? <Empty text="لا قياسات" /> : <table><tbody>
            {data.metrics.map((x: Any) => <tr key={x.id}><td>{x.measured_on}</td><td>{x.weight_kg} كغم</td>
              <td>BMI {x.bmi.value} · {x.bmi.category}</td></tr>)}
          </tbody></table>}
          <button className="btn ghost small" onClick={() => setModal('metric')}>+ قياس وزن</button>
        </div>
        <div className="card"><h3>الحضور الأخير</h3>
          {data.checkins.length === 0 ? <Empty text="لا حضور مسجل" /> : <table><tbody>
            {data.checkins.slice(0, 10).map((c: Any) => <tr key={c.id}><td dir="ltr">{String(c.checked_at).slice(0, 16)}</td><td className="muted">{c.method}</td></tr>)}
          </tbody></table>}
        </div>
        <div className="card"><h3>حجوزات الحصص</h3>
          {data.bookings.length === 0 ? <Empty text="لا حجوزات" /> : <table><tbody>
            {data.bookings.slice(0, 10).map((b: Any) => <tr key={b.id}><td>{b.session_name}</td><td>{b.date} {b.start_time}</td><td><Badge status={b.status} /></td></tr>)}
          </tbody></table>}
        </div>
      </div>

      {modal === 'membership' && <Modal title="اشتراك جديد / تجديد" onClose={() => setModal('')}>
        <form style={{ display: 'grid', gap: '.8rem' }} onSubmit={(e) => { e.preventDefault(); act(() => api('/api/memberships', { method: 'POST', body: { memberId: id, planId: Number(form.planId || plans.data?.plans?.[0]?.id), installments: Number(form.installments), startDate: form.startDate || undefined } }), 'تم إنشاء الاشتراك'); }}>
          <Field label="الباقة"><select value={form.planId} onChange={(e) => setForm({ ...form, planId: e.target.value })}>
            {(plans.data?.plans ?? []).filter((p: Any) => p.active).map((p: Any) => <option key={p.id} value={p.id}>{p.name} — {money(p.price_minor, gym.currency)} / {p.duration_months} شهر</option>)}
          </select></Field>
          <div className="form-grid">
            <Field label="تاريخ البدء"><input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></Field>
            <Field label="عدد الأقساط"><input type="number" min="1" max="24" value={form.installments} onChange={(e) => setForm({ ...form, installments: e.target.value })} /></Field>
          </div>
          <p className="muted">الخصم العائلي ({gym.familyDiscountPct}٪) يُطبق تلقائيًا من العضو الثاني في العائلة نفسها.</p>
          <button className="btn">إنشاء الاشتراك</button>
        </form></Modal>}
      {modal === 'pay' && current && <Modal title="تسجيل دفعة" onClose={() => setModal('')}>
        <form style={{ display: 'grid', gap: '.8rem' }} onSubmit={async (e) => {
          e.preventDefault();
          const r = await act(() => api(`/api/memberships/${current.id}/payments`, { method: 'POST', body: { amountMinor: toMinor(form.amount), method: form.method } }), 'سُجلت الدفعة');
          if (r) { setReceipt({ payment: { ...r.payment, member_name: m.name }, gym, qr: r.qr }); setModal('receipt'); }
        }}>
          <Field label={`المبلغ (${gym.currency})`}><input type="number" step="0.01" min="0" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
          <Field label="الطريقة"><select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
            <option value="cash">نقدًا</option><option value="card">بطاقة</option><option value="transfer">تحويل</option></select></Field>
          <button className="btn">تسجيل وإصدار إيصال</button>
        </form></Modal>}
      {modal === 'freeze' && current && <Modal title="تجميد الاشتراك" onClose={() => setModal('')}>
        <form style={{ display: 'grid', gap: '.8rem' }} onSubmit={(e) => { e.preventDefault(); act(() => api(`/api/memberships/${current.id}/freeze`, { method: 'POST', body: { days: Number(form.days) } }), 'جُمّد الاشتراك ومُدّد الانتهاء'); }}>
          <Field label={`عدد الأيام (${gym.minFreezeDays}–${gym.maxFreezeDays})`}><input type="number" required value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></Field>
          <p className="muted">التجميد يوقف الاشتراك ويمدّد تاريخ الانتهاء بعدد أيام التجميد.</p>
          <button className="btn">تجميد</button>
        </form></Modal>}
      {modal === 'metric' && <Modal title="قياس وزن" onClose={() => setModal('')}>
        <form style={{ display: 'grid', gap: '.8rem' }} onSubmit={(e) => { e.preventDefault(); act(() => api(`/api/members/${id}/metrics`, { method: 'POST', body: { weightKg: Number(form.weight) } }), 'سُجل القياس'); }}>
          <Field label="الوزن (كغم)"><input type="number" step="0.1" required value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} /></Field>
          <button className="btn">حفظ</button>
        </form></Modal>}
      {modal === 'card' && card && <Modal title="بطاقة العضو" onClose={() => setModal('')}>
        <div className="print-area">
          <div className="gym-name">{card.gym.name}</div>
          <img src={card.qr} alt="QR" />
          <div><strong>{card.member.name}</strong></div>
          <div className="code">{card.member.code}</div>
          <div>{card.member.membership ? `${card.member.membership.plan_name} · حتى ${card.member.membership.end_date}` : 'بدون اشتراك فعّال'}</div>
        </div>
        <button className="btn no-print" style={{ marginTop: '1rem' }} onClick={() => window.print()}>🖨️ طباعة البطاقة</button>
      </Modal>}
      {modal === 'receipt' && receipt && <Modal title="إيصال دفع" onClose={() => setModal('')}>
        <div className="print-area">
          <div className="gym-name">{receipt.gym.name}</div>
          <p>إيصال استلام من <strong>{receipt.payment.member_name}</strong></p>
          <p style={{ fontSize: '1.6rem', fontWeight: 800 }}>{money(receipt.payment.amount_minor, gym.currency)}</p>
          <img src={receipt.qr} alt="QR" style={{ width: 140, height: 140 }} />
          <div className="code">{receipt.payment.receipt_code}</div>
          <div>{String(receipt.payment.paid_at).slice(0, 16)} · {receipt.payment.method}</div>
        </div>
        <button className="btn no-print" style={{ marginTop: '1rem' }} onClick={() => window.print()}>🖨️ طباعة الإيصال</button>
      </Modal>}
    </>
  );
}

function Plans({ gym }: { gym: Any }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad('/api/plans');
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ name: '', durationMonths: '1', price: '', joiningFee: '0', description: '' });
  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/plans', { method: 'POST', body: { name: form.name, durationMonths: Number(form.durationMonths), priceMinor: toMinor(form.price), joiningFeeMinor: toMinor(form.joiningFee), description: form.description } });
      toast('أُضيفت الباقة'); setShow(false); reload();
    } catch (err) { errToast(toast)(err); }
  };
  return (
    <>
      <div className="page-head"><h1>باقات الاشتراك</h1><button className="btn" onClick={() => setShow(true)}>+ باقة جديدة</button></div>
      {loading ? <Spinner /> : error ? <ErrorState text={error} retry={reload} />
        : data.plans.length === 0 ? <Empty text="لا باقات بعد" /> : (
        <div className="grid">{data.plans.map((p: Any) => (
          <div className="card" key={p.id} style={{ opacity: p.active ? 1 : .55 }}>
            <h3>{p.name} {!p.active && <span className="badge muted">موقوفة</span>}</h3>
            <div className="stat-value">{money(p.price_minor, gym.currency)}</div>
            <p className="muted">{p.duration_months} شهر · رسوم انتساب {money(p.joining_fee_minor, gym.currency)}<br />{p.description}</p>
            <button className="btn ghost small" onClick={async () => { await api(`/api/plans/${p.id}`, { method: 'PATCH', body: { active: !p.active } }); reload(); }}>
              {p.active ? 'إيقاف' : 'تفعيل'}</button>
          </div>))}</div>)}
      {show && <Modal title="باقة جديدة" onClose={() => setShow(false)}>
        <form onSubmit={create} style={{ display: 'grid', gap: '.8rem' }}>
          <Field label="الاسم"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="شهري / سنوي / طالب" /></Field>
          <div className="form-grid">
            <Field label="المدة (أشهر)"><input type="number" min="1" required value={form.durationMonths} onChange={(e) => setForm({ ...form, durationMonths: e.target.value })} /></Field>
            <Field label={`السعر (${gym.currency})`}><input type="number" step="0.01" min="0" required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></Field>
            <Field label="رسوم الانتساب"><input type="number" step="0.01" min="0" value={form.joiningFee} onChange={(e) => setForm({ ...form, joiningFee: e.target.value })} /></Field>
          </div>
          <Field label="الوصف"><textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <button className="btn">إضافة الباقة</button>
        </form></Modal>}
    </>
  );
}

function Classes({ gym }: { gym: Any }) {
  const toast = useToast();
  const sessions = useLoad('/api/classes/sessions');
  const templates = useLoad('/api/classes/templates');
  const trainers = useLoad('/api/trainers');
  const members = useLoad('/api/members');
  const [modal, setModal] = useState<'' | 'session' | 'template' | 'bookings'>('');
  const [selected, setSelected] = useState<Any>(null);
  const [form, setForm] = useState({ name: '', date: '', startTime: '18:00', capacity: '15', price: '0', trainerId: '', weekday: '1', durationMin: '60', memberId: '' });
  const refresh = () => { sessions.reload(); templates.reload(); };
  const openBookings = async (s: Any) => { setSelected(await api(`/api/classes/sessions/${s.id}/bookings`)); setModal('bookings'); };
  const reloadBookings = async () => { if (selected) setSelected(await api(`/api/classes/sessions/${selected.session.id}/bookings`)); sessions.reload(); };
  const trainerOptions = (trainers.data?.trainers ?? []).filter((t: Any) => t.active);
  const classForm = (kind: 'session' | 'template') => (
    <form style={{ display: 'grid', gap: '.8rem' }} onSubmit={async (e) => {
      e.preventDefault();
      try {
        if (kind === 'session') await api('/api/classes/sessions', { method: 'POST', body: { name: form.name, date: form.date, startTime: form.startTime, capacity: Number(form.capacity), priceMinor: toMinor(form.price), trainerId: form.trainerId ? Number(form.trainerId) : undefined, durationMin: Number(form.durationMin) } });
        else await api('/api/classes/templates', { method: 'POST', body: { name: form.name, weekday: Number(form.weekday), startTime: form.startTime, capacity: Number(form.capacity), priceMinor: toMinor(form.price), trainerId: form.trainerId ? Number(form.trainerId) : undefined, durationMin: Number(form.durationMin) } });
        toast('تم الحفظ'); setModal(''); refresh();
      } catch (err) { errToast(toast)(err); }
    }}>
      <Field label="اسم الحصة"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="يوغا / حديد / HIIT" /></Field>
      <div className="form-grid">
        {kind === 'session'
          ? <Field label="التاريخ"><input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
          : <Field label="اليوم أسبوعيًا"><select value={form.weekday} onChange={(e) => setForm({ ...form, weekday: e.target.value })}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>}
        <Field label="الوقت"><input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></Field>
        <Field label="السعة"><input type="number" min="1" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} /></Field>
        <Field label="المدة (دقيقة)"><input type="number" min="10" value={form.durationMin} onChange={(e) => setForm({ ...form, durationMin: e.target.value })} /></Field>
        <Field label={`سعر الحصة (${gym.currency})`}><input type="number" step="0.01" min="0" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></Field>
        <Field label="المدرّب"><select value={form.trainerId} onChange={(e) => setForm({ ...form, trainerId: e.target.value })}>
          <option value="">بدون مدرّب</option>{trainerOptions.map((t: Any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      </div>
      <button className="btn">حفظ</button>
    </form>
  );
  return (
    <>
      <div className="page-head"><h1>الحصص</h1>
        <div className="row-actions">
          <button className="btn ghost" onClick={() => setModal('template')}>+ قالب أسبوعي</button>
          <button className="btn" onClick={() => setModal('session')}>+ حصة بتاريخ</button>
        </div></div>
      <p className="muted">الحجز يفتح قبل {gym.bookingOpenDays} أيام ويغلق قبل {gym.bookingCloseHours} ساعة من بدء الحصة. عند اكتمال السعة يدخل الحجز قائمة الانتظار ويُرقّى تلقائيًا عند إلغاء.</p>
      {sessions.loading ? <Spinner /> : sessions.error ? <ErrorState text={sessions.error} retry={sessions.reload} />
        : sessions.data.sessions.length === 0 ? <Empty text="لا حصص في الأسبوعين القادمين — أنشئ قالبًا وولّد حصصه" /> : (
        <div className="grid">{sessions.data.sessions.map((s: Any) => (
          <div className="card" key={s.id}>
            <h3>{s.name}</h3>
            <p className="muted">{s.date} · {s.start_time} · {s.duration_min} دقيقة{s.trainerName ? ` · ${s.trainerName}` : ''}</p>
            <div className="progress"><div style={{ width: `${s.occupancyPct}%` }} /></div>
            <p className="muted">{s.booked}/{s.capacity} محجوز ({s.occupancyPct}٪){s.waitlisted ? ` · ${s.waitlisted} انتظار` : ''} · <Badge status={s.status === 'scheduled' ? 'booked' : s.status} /></p>
            <button className="btn ghost small" onClick={() => openBookings(s)}>الحجوزات والحضور</button>
          </div>))}</div>)}
      <h2 style={{ margin: '1.4rem 0 .8rem' }}>القوالب الأسبوعية</h2>
      {templates.data?.templates?.length ? (
        <div className="table-wrap"><table><thead><tr><th>الحصة</th><th>اليوم</th><th>الوقت</th><th>السعة</th><th></th></tr></thead>
          <tbody>{templates.data.templates.map((t: Any) => (
            <tr key={t.id}><td>{t.name}</td><td>{WEEKDAYS[t.weekday]}</td><td>{t.start_time}</td><td>{t.capacity}</td>
              <td><button className="btn ghost small" onClick={async () => {
                const r = await api(`/api/classes/templates/${t.id}/generate`, { method: 'POST', body: { weeks: 4 } });
                toast(`وُلّدت ${r.created} حصة لأربعة أسابيع`); sessions.reload();
              }}>توليد 4 أسابيع</button></td></tr>))}</tbody></table></div>
      ) : <Empty text="لا قوالب بعد" />}
      {modal === 'session' && <Modal title="حصة بتاريخ محدد" onClose={() => setModal('')}>{classForm('session')}</Modal>}
      {modal === 'template' && <Modal title="قالب حصة أسبوعي" onClose={() => setModal('')}>{classForm('template')}</Modal>}
      {modal === 'bookings' && selected && <Modal title={`حجوزات: ${selected.session.name} · ${selected.session.date}`} onClose={() => setModal('')}>
        <form className="row-actions" style={{ marginBottom: '1rem' }} onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await api(`/api/classes/sessions/${selected.session.id}/book`, { method: 'POST', body: { memberId: Number(form.memberId || members.data?.members?.[0]?.id) } });
            toast(r.booking.status === 'waitlist' ? 'أُضيف لقائمة الانتظار' : 'تم الحجز'); reloadBookings();
          } catch (err) { errToast(toast)(err); }
        }}>
          <select value={form.memberId} onChange={(e) => setForm({ ...form, memberId: e.target.value })} style={{ flex: 1 }}>
            {(members.data?.members ?? []).map((m: Any) => <option key={m.id} value={m.id}>{m.name} ({m.code})</option>)}
          </select>
          <button className="btn small">حجز لعضو</button>
        </form>
        {selected.bookings.length === 0 ? <Empty text="لا حجوزات بعد" /> : (
          <table><tbody>{selected.bookings.map((b: Any) => (
            <tr key={b.id}><td>{b.member_name}<div className="muted" dir="ltr">{b.member_code}</div></td>
              <td><Badge status={b.status} /></td>
              <td><div className="row-actions">
                {['booked', 'no_show'].includes(b.status) && <button className="btn small" onClick={async () => { await api(`/api/classes/bookings/${b.id}/attendance`, { method: 'POST', body: { status: 'attended' } }); reloadBookings(); }}>حضر</button>}
                {b.status === 'booked' && <button className="btn ghost small" onClick={async () => { await api(`/api/classes/bookings/${b.id}/attendance`, { method: 'POST', body: { status: 'no_show' } }); reloadBookings(); }}>لم يحضر</button>}
                {['booked', 'waitlist'].includes(b.status) && <button className="btn danger small" onClick={async () => {
                  const r = await api(`/api/classes/bookings/${b.id}`, { method: 'DELETE' });
                  toast(r.promoted ? 'أُلغي الحجز ورُقّي أول المنتظرين' : 'أُلغي الحجز'); reloadBookings();
                }}>إلغاء</button>}
              </div></td></tr>))}</tbody></table>)}
      </Modal>}
    </>
  );
}

function Checkin({ gym, openMember }: { gym: Any; openMember: (id: number) => void }) {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [result, setResult] = useState<Any>(null);
  const today = useLoad('/api/checkins/today');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ code: code.trim(), method: 'code' }),
      });
      const data = await res.json();
      setResult({ ...data, ok: res.ok });
      if (res.ok) { toast(data.message); setCode(''); today.reload(); }
    } catch { toast('تعذّر الاتصال بالخادم', 'err'); }
  };
  return (
    <>
      <div className="page-head"><h1>مكتب الدخول</h1><span className="muted">دخول اليوم: {today.data?.count ?? '…'}</span></div>
      <form className="card" onSubmit={submit} style={{ display: 'grid', gap: '1rem', maxWidth: 560 }}>
        <p className="muted">امسح QR بطاقة العضو (يُدخل الكود تلقائيًا في معظم القارئات) أو اكتب كود العضو ثم Enter.</p>
        <input className="checkin-big" dir="ltr" autoFocus placeholder="ND-XXXXXX" value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn">تسجيل الدخول</button>
      </form>
      {result && (
        <div className={`card ${result.ok ? (result.warn ? 'result-warn' : 'result-ok') : 'result-err'}`} style={{ marginTop: '1rem', maxWidth: 560 }}>
          <h3>{result.ok ? (result.warn ? '⚠️ دخول مع تنبيه' : '✅ تم الدخول') : '⛔ مرفوض'}</h3>
          <p>{result.message || result.error}</p>
          {result.member && <p><a href="#" onClick={(e) => { e.preventDefault(); openMember(result.member.id); }}>{result.member.name}</a>
            {' · '}<span dir="ltr">{result.member.code}</span>
            {result.membership && <> · {result.membership.plan_name} حتى {result.membership.end_date} <Badge status={result.membership.status} /></>}</p>}
        </div>)}
      <h2 style={{ margin: '1.4rem 0 .8rem' }}>دخول اليوم</h2>
      {today.loading ? <Spinner /> : today.data.checkins.length === 0 ? <Empty text="لا دخول مسجل اليوم بعد" /> : (
        <div className="table-wrap"><table><tbody>
          {today.data.checkins.map((c: Any) => (
            <tr key={c.id}><td><a href="#" onClick={(e) => { e.preventDefault(); openMember(c.member_id); }}>{c.member_name}</a></td>
              <td dir="ltr">{c.member_code}</td><td dir="ltr">{String(c.checked_at).slice(11, 16)}</td><td className="muted">{c.method}</td></tr>))}
        </tbody></table></div>)}
      <p className="muted">بوابة الأعضاء: <span dir="ltr">/member/{gym.slug}</span></p>
    </>
  );
}

function Trainers({ gym }: { gym: Any }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad('/api/trainers');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const report = useLoad(`/api/reports/trainers?month=${month}`, [month]);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', specialty: '', commissionPct: '10', perAttendee: '0' });
  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/trainers', { method: 'POST', body: { name: form.name, phone: form.phone, specialty: form.specialty, commissionPct: Number(form.commissionPct), perAttendeeMinor: toMinor(form.perAttendee) } });
      toast('أُضيف المدرّب'); setShow(false); reload(); report.reload();
    } catch (err) { errToast(toast)(err); }
  };
  return (
    <>
      <div className="page-head"><h1>المدرّبون والعمولات</h1><button className="btn" onClick={() => setShow(true)}>+ مدرّب جديد</button></div>
      {loading ? <Spinner /> : error ? <ErrorState text={error} retry={reload} />
        : data.trainers.length === 0 ? <Empty text="لا مدرّبون بعد" /> : (
        <div className="grid">{data.trainers.map((t: Any) => (
          <div className="card" key={t.id} style={{ opacity: t.active ? 1 : .55 }}>
            <h3>{t.name}</h3>
            <p className="muted">{t.specialty}<br /><span dir="ltr">{t.phone}</span><br />
              عمولة {t.commission_pct}٪ من إيراد الحصص{t.per_attendee_minor ? ` + ${money(t.per_attendee_minor, gym.currency)} لكل حاضر` : ''}</p>
            <button className="btn ghost small" onClick={async () => { await api(`/api/trainers/${t.id}`, { method: 'PATCH', body: { active: !t.active } }); reload(); }}>
              {t.active ? 'إيقاف' : 'تفعيل'}</button>
          </div>))}</div>)}
      <div className="page-head" style={{ marginTop: '1.4rem' }}><h2>تقرير العمولات الشهري</h2>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 190 }} /></div>
      {report.loading ? <Spinner /> : report.data?.trainers?.length ? (
        <div className="table-wrap"><table>
          <thead><tr><th>المدرّب</th><th>حصص</th><th>حاضرون</th><th>إيراد الحصص</th><th>العمولة المستحقة</th></tr></thead>
          <tbody>{report.data.trainers.map((r: Any) => (
            <tr key={r.trainer.id}><td>{r.trainer.name}</td><td>{r.sessions}</td><td>{r.attendees}</td>
              <td>{money(r.revenueMinor, gym.currency)}</td><td><strong>{money(r.commissionMinor, gym.currency)}</strong></td></tr>))}
          </tbody></table></div>
      ) : <Empty text="لا بيانات عمولات لهذا الشهر" />}
      <p className="muted">العمولة تُحسب من الحاضرين فعليًا (attended) في حصص الشهر: نسبة من إيراد الحصة + مبلغ ثابت لكل حاضر إن وُجد.</p>
      {show && <Modal title="مدرّب جديد" onClose={() => setShow(false)}>
        <form onSubmit={create} style={{ display: 'grid', gap: '.8rem' }}>
          <Field label="الاسم"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="form-grid">
            <Field label="الهاتف"><input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="التخصص"><input value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} placeholder="حديد / يوغا / كارديو" /></Field>
            <Field label="عمولة ٪ من الإيراد"><input type="number" min="0" max="100" value={form.commissionPct} onChange={(e) => setForm({ ...form, commissionPct: e.target.value })} /></Field>
            <Field label={`مبلغ لكل حاضر (${gym.currency})`}><input type="number" step="0.01" min="0" value={form.perAttendee} onChange={(e) => setForm({ ...form, perAttendee: e.target.value })} /></Field>
          </div>
          <button className="btn">إضافة المدرّب</button>
        </form></Modal>}
    </>
  );
}

function Reports({ gym }: { gym: Any }) {
  const toast = useToast();
  const payments = useLoad('/api/payments');
  const notifications = useLoad('/api/notifications');
  const dl = async (name: string) => {
    try { await downloadCsv(`/api/reports/${name}.csv`, `nadi-${name}.csv`); toast('نُزّل التقرير'); }
    catch (err) { errToast(toast)(err); }
  };
  return (
    <>
      <div className="page-head"><h1>التقارير</h1></div>
      <div className="grid">
        {[['members', '👥 الأعضاء', 'الحالة والانتهاء والمستحق وآخر زيارة ومخاطر التسرب'],
          ['payments', '💵 المدفوعات', 'كل الدفعات مع أرقام الإيصالات'],
          ['attendance', '📷 الحضور', 'سجل تسجيل الدخول كاملًا']].map(([name, title, text]) => (
          <div className="card" key={name}><h3>{title}</h3><p className="muted">{text}</p>
            <button className="btn small" onClick={() => dl(name)}>تنزيل CSV</button></div>
        ))}
      </div>
      <p className="muted">ملفات CSV بترميز UTF-8 مع BOM لتظهر العربية صحيحة في Excel.</p>
      <h2 style={{ margin: '1.2rem 0 .8rem' }}>أقساط متأخرة</h2>
      {payments.loading ? <Spinner /> : payments.data.overdue.length === 0 ? <Empty text="لا متأخرات 🎉" /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>العضو</th><th>الهاتف</th><th>الاستحقاق</th><th>المتبقي</th></tr></thead>
          <tbody>{payments.data.overdue.map((i: Any) => (
            <tr key={i.id}><td>{i.member_name}</td><td dir="ltr">{i.phone}</td><td>{i.due_date}</td>
              <td>{money(i.amount_minor - i.paid_minor, gym.currency)}</td></tr>))}
          </tbody></table></div>)}
      <h2 style={{ margin: '1.4rem 0 .8rem' }}>سجل الإشعارات</h2>
      <p className="muted">الإشعارات تُسجَّل فقط (log-only) — نادي لا يرسل رسائل ولا يدّعي الإرسال. يمكن توصيل مزوّد WhatsApp Business/SMS لاحقًا عبر طبقة القنوات.</p>
      {notifications.loading ? <Spinner /> : notifications.data.notifications.length === 0 ? <Empty text="لا إشعارات مسجلة" /> : (
        <div className="table-wrap"><table><tbody>
          {notifications.data.notifications.slice(0, 20).map((n: Any) => (
            <tr key={n.id}><td className="muted">{String(n.created_at).slice(0, 16)}</td><td>{n.template}</td>
              <td dir="ltr">{n.recipient}</td><td>{n.body}</td><td><span className="badge muted">{n.channel}: {n.status}</span></td></tr>))}
        </tbody></table></div>)}
    </>
  );
}

function Settings({ gym, reloadMe }: { gym: Any; reloadMe: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    name: gym.name, slug: gym.slug, city: gym.city, currency: gym.currency,
    graceDays: String(gym.graceDays), maxFreezeDays: String(gym.maxFreezeDays), minFreezeDays: String(gym.minFreezeDays),
    bookingOpenDays: String(gym.bookingOpenDays), bookingCloseHours: String(gym.bookingCloseHours),
    familyDiscountPct: String(gym.familyDiscountPct),
  });
  const set = (k: string) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/gym', { method: 'PATCH', body: {
        ...form, graceDays: Number(form.graceDays), maxFreezeDays: Number(form.maxFreezeDays),
        minFreezeDays: Number(form.minFreezeDays), bookingOpenDays: Number(form.bookingOpenDays),
        bookingCloseHours: Number(form.bookingCloseHours), familyDiscountPct: Number(form.familyDiscountPct),
      } });
      toast('حُفظت الإعدادات'); reloadMe();
    } catch (err) { errToast(toast)(err); }
  };
  return (
    <>
      <div className="page-head"><h1>إعدادات النادي</h1></div>
      <form className="card" onSubmit={save} style={{ display: 'grid', gap: '1rem', maxWidth: 720 }}>
        <div className="form-grid">
          <Field label="اسم النادي"><input required value={form.name} onChange={set('name')} /></Field>
          <Field label="رابط بوابة العضو"><input required dir="ltr" value={form.slug} onChange={set('slug')} /></Field>
          <Field label="المدينة"><input value={form.city} onChange={set('city')} /></Field>
          <Field label="العملة"><select value={form.currency} onChange={set('currency')}>
            <option value="ILS">شيكل ₪</option><option value="JOD">دينار أردني</option><option value="EGP">جنيه مصري</option><option value="USD">دولار</option>
          </select></Field>
        </div>
        <h3>سياسات الاشتراك</h3>
        <div className="form-grid">
          <Field label="أيام فترة السماح بعد الانتهاء"><input type="number" min="0" value={form.graceDays} onChange={set('graceDays')} /></Field>
          <Field label="خصم العائلة ٪ (من العضو الثاني)"><input type="number" min="0" max="90" value={form.familyDiscountPct} onChange={set('familyDiscountPct')} /></Field>
          <Field label="الحد الأقصى لأيام التجميد"><input type="number" min="0" value={form.maxFreezeDays} onChange={set('maxFreezeDays')} /></Field>
          <Field label="الحد الأدنى لأيام التجميد"><input type="number" min="1" value={form.minFreezeDays} onChange={set('minFreezeDays')} /></Field>
        </div>
        <h3>سياسات حجز الحصص</h3>
        <div className="form-grid">
          <Field label="يفتح الحجز قبل (أيام)"><input type="number" min="1" value={form.bookingOpenDays} onChange={set('bookingOpenDays')} /></Field>
          <Field label="يغلق الحجز قبل (ساعات)"><input type="number" min="0" value={form.bookingCloseHours} onChange={set('bookingCloseHours')} /></Field>
        </div>
        <p className="muted">رابط بوابة أعضائك: <span dir="ltr">/member/{form.slug}</span> — شاركه مع الأعضاء للدخول برقم الهاتف وكود العضوية.</p>
        <button className="btn">حفظ الإعدادات</button>
      </form>
    </>
  );
}
