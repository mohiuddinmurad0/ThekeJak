import { useEffect, useState } from 'react';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { api, loadDraft, message, money, type Config, type Draft } from './client';
import { isTemplate, templateKeys, templates, type Template } from '../shared/book';
import { Preview } from './preview';
import { Orders, OrderPage } from './orders';

export function Alert({ error }: { error: string }) {
  return error ? <p role="alert" className="notice error">{error}</p> : null;
}

export function Shell({ children, session }: { children: React.ReactNode; session?: Session | null }) {
  return <>
    <header className="header">
      <a href="/" className="wordmark"><img src="/icon.png" alt="" /> থেকে যাক <span lang="en">ThekeJak</span></a>
      <nav aria-label="মূল নেভিগেশন">
        <a href="/#templates">টেমপ্লেট</a>
        <a href="/orders">{session ? 'আমার বই' : 'সাইন ইন'}</a>
      </nav>
    </header>
    <main>{children}</main>
    <footer className="footer"><a href="/" className="footer-name">থেকে যাক</a><span>ছবি আর কথায় আপনার স্মৃতির বই।</span></footer>
  </>;
}

function Landing() {
  return <>
    <div className="hero content">
      <div className="hero-copy">
        <h1>কিছু মুহূর্ত<br />বই হয়ে <em>থাকুক।</em></h1>
        <p>একটা ছবি আর আপনার নিজের কথা। সেখান থেকেই শুরু হোক পরিবার, ভালোবাসা বা বিদায়ের গল্প।</p>
        <a className="button primary" href="#templates">এক পাতা ফ্রি বানান <span aria-hidden="true">→</span></a>
      </div>
      <figure className="hero-photo"><img src="/storybook-hero.jpg" fetchPriority="high" alt="পুরোনো পারিবারিক ছবি দিয়ে সাজানো লাল মলাটের একটি নমুনা বই" /></figure>
    </div>
    <section className="content templates" id="templates" aria-labelledby="templates-title">
      <div className="section-title"><h2 id="templates-title">কোন গল্পটা রেখে যাবেন?</h2><p>একটা উপলক্ষ বেছে প্রথম পাতা বানান।</p></div>
      <div className="template-grid">{templateKeys.map((key) => {
        const item = templates[key];
        return <a key={key} className={'template-card ' + item.mood} href={'/create/' + key}>
          <div className="mini-book" aria-hidden="true"><span>{item.cover}</span></div>
          <div><h3>{item.name}</h3><p>{item.detail}</p></div>
          <span className="card-arrow" aria-hidden="true">→</span>
        </a>;
      })}</div>
    </section>
  </>;
}

async function signIn(db: SupabaseClient, next: string) {
  const { error } = await db.auth.signInWithOAuth({
    provider: 'google', options: { redirectTo: window.location.origin + next },
  });
  if (error) throw new Error('Google দিয়ে সাইন ইন করা যায়নি। আবার চেষ্টা করুন।');
}

function SignIn({ db, next }: { db: SupabaseClient | null; next: string }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <section className="narrow panel">
    <h1>আপনার বই</h1>
    <p>অর্ডার, খসড়া ও ফাইনাল বই দেখতে Google দিয়ে সাইন ইন করুন।</p>
    <Alert error={error} />
    {db ? <button type="button" className="button primary" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await signIn(db, next); } catch (cause) { setError(message(cause)); setBusy(false); }
    }}>{busy ? 'অপেক্ষা করুন…' : 'Google দিয়ে সাইন ইন'}</button>
      : <p className="notice">অর্ডার পরিষেবা এখনো চালু হয়নি। ফ্রি প্রিভিউ বানাতে পারেন।</p>}
  </section>;
}

function Checkout({ db, session, config }: { db: SupabaseClient | null; session: Session | null; config: Config }) {
  const [draft, setDraft] = useState<Draft | null>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadDraft().then(value => setDraft(value ?? null)).catch(() => setDraft(null)); }, []);
  if (draft === undefined) return <p role="status" className="narrow">প্রিভিউ খোলা হচ্ছে…</p>;
  if (!draft?.body) return <section className="narrow panel"><h1>আগে একটি পাতা বানান</h1><a className="button primary" href="/#templates">টেমপ্লেট দেখুন</a></section>;
  return <section className="narrow panel">
    <a href={'/create/' + draft.template} className="text-link">← প্রিভিউয়ে ফিরুন</a>
    <h1>পুরো বই অর্ডার করুন</h1>
    <p className="price">{money(config.price)} <span>ডিজিটাল PDF</span></p>
    <p>৫টা গল্প, ১০টা পর্যন্ত ছবি, একটি কভার ও একবার সংশোধন।</p>
    <Alert error={error} />
    {db && config.paymentUrl ? session ? <form onSubmit={async (event) => {
      event.preventDefault(); setBusy(true); setError('');
      const values = new FormData(event.currentTarget);
      try {
        await api('orders', { ...draft, photo: undefined, recipient: values.get('recipient'), giftFrom: values.get('giftFrom') }, db);
        window.location.assign('/orders/' + draft.orderId);
      } catch (cause) { setError(message(cause)); setBusy(false); }
    }}>
      <label>কভারে কার নাম থাকবে?<input name="recipient" required maxLength={120} autoComplete="off" /></label>
      <label>কে বইটা দিচ্ছেন?<input name="giftFrom" maxLength={120} autoComplete="off" /></label>
      <button type="submit" className="button primary" disabled={busy}>{busy ? 'অর্ডার তৈরি হচ্ছে…' : 'অর্ডার তৈরি করুন'}</button>
    </form> : <button className="button primary" disabled={busy} type="button" onClick={async () => {
      setBusy(true);
      try { await signIn(db, '/checkout'); } catch (cause) { setError(message(cause)); setBusy(false); }
    }}>{busy ? 'অপেক্ষা করুন…' : 'Google দিয়ে সাইন ইন করে এগোন'}</button>
      : <p className="notice">অর্ডার নেওয়া শুরু হলে এই পেজ থেকে বই কিনতে পারবেন।</p>}
  </section>;
}

export function App() {
  const [config, setConfig] = useState<Config>();
  const [db, setDb] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    api<Config>('config').then(async configData => {
      if (!active) return;
      setConfig(configData);
      if (configData.supabaseUrl && configData.supabaseKey) {
        const connection = createClient(configData.supabaseUrl, configData.supabaseKey, { auth: { flowType: 'pkce' } });
        setDb(connection);
        const { data } = connection.auth.onAuthStateChange((_, next) => { if (active) setSession(next); });
        unsubscribe = () => data.subscription.unsubscribe();
        const result = await connection.auth.getSession();
        if (active) setSession(result.data.session);
      }
    }).catch(() => { if (active) setError('সংযোগ পাওয়া যায়নি। পেজটি আবার খুলুন।'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; unsubscribe?.(); };
  }, []);
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  const candidate = path.startsWith('/create/') ? path.split('/')[2] : null;
  const template: Template | undefined = isTemplate(candidate) ? candidate : undefined;
  let content: React.ReactNode;
  if (path === '/') content = <Landing />;
  else if (template) content = <Preview key={template} template={template} />;
  else if (loading) content = <p role="status" className="narrow">অপেক্ষা করুন…</p>;
  else if (error) content = <div className="narrow"><Alert error={error} /></div>;
  else if (path === '/checkout' && config) content = <Checkout db={db} config={config} session={session} />;
  else if (path === '/orders' || path === '/admin' || /^\/(?:admin\/)?orders\/[^/]+$/.test(path)) {
    const admin = path.startsWith('/admin');
    if (!db || !session) content = <SignIn db={db} next={path} />;
    else if (path === '/orders' || path === '/admin') content = <Orders db={db} admin={admin} />;
    else if (config) content = <OrderPage db={db} admin={admin} orderId={path.split('/').at(-1)!} config={config} />;
  } else content = <section className="narrow panel"><h1>পাতাটি পাওয়া যায়নি</h1><a href="/">প্রথম পাতায় ফিরুন</a></section>;
  return <Shell session={session}>{content}</Shell>;
}
