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
    <a className="skip-link" href="#main-content">মূল অংশে যান</a>
    <header className="header">
      <div className="content header-inner">
        <a href="/" className="wordmark"><img src="/icon.png" width="40" height="40" alt="" /> থেকে যাক</a>
        <nav aria-label="মূল নেভিগেশন">
          <a href="/#templates">টেমপ্লেট</a>
          <a className="nav-account" href="/orders">{session ? 'আমার বই' : 'সাইন ইন'}</a>
        </nav>
      </div>
    </header>
    <main id="main-content" tabIndex={-1}>{children}</main>
  </>;
}

function Landing() {
  return <>
    <section className="hero content" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="hero-kicker">ছবি আর গল্প দিয়ে তৈরি ব্যক্তিগত বই</p>
        <h1 id="hero-title">স্মৃতি থাকুক<br /><em>বইয়ের পাতায়।</em></h1>
        <p className="hero-description">প্রিয় মানুষের জন্য ছবি, লেখা বা বাংলা ভয়েস থেকে বানান স্মৃতির বই। প্রথম পাতাটি ফ্রি বানিয়ে দেখে নিন।</p>
        <div className="hero-actions">
          <a className="button primary" href="#templates">প্রথম পাতা বানান <span aria-hidden="true">→</span></a>
          <a className="text-link" href="#how-it-works">কীভাবে কাজ করে</a>
        </div>
      </div>
      <figure className="hero-photo">
        <img src="/storybook-hero.jpg" width="1200" height="800" fetchPriority="high" alt="পুরোনো পারিবারিক ছবি দিয়ে সাজানো লাল মলাটের একটি নমুনা বই" />
        <figcaption>পারিবারিক স্মৃতির বইয়ের নমুনা</figcaption>
      </figure>
    </section>
    <section className="content templates" id="templates" aria-labelledby="templates-title">
      <div className="section-title"><h2 id="templates-title">উপলক্ষ বেছে শুরু করুন</h2><p>প্রতিটি টেমপ্লেটের প্রথম পাতা ফ্রি।</p></div>
      <div className="template-grid">{templateKeys.map((key) => {
        const item = templates[key];
        return <a key={key} className={'template-card ' + item.mood} href={'/create/' + key}>
          <div className="template-art" aria-hidden="true"><div className="mini-book"><span>{item.cover}</span></div></div>
          <div className="template-copy"><div><h3>{item.name}</h3><p>{item.detail}</p></div><span className="card-arrow" aria-hidden="true">→</span></div>
        </a>;
      })}</div>
    </section>
    <section className="content how" id="how-it-works" aria-labelledby="how-title">
      <div className="section-title"><h2 id="how-title">এক পাতা থেকে পুরো বই</h2></div>
      <ol className="how-steps">
        <li><h3>গল্প দিন</h3><p>টেমপ্লেট বেছে লিখুন বা বাংলা ভয়েস দিন। ছবি যোগ করতে পারেন।</p></li>
        <li><h3>প্রথম পাতা দেখুন</h3><p>প্রিভিউ তৈরি হলে লেখা ও শিরোনাম নিজের মতো ঠিক করুন।</p></li>
        <li><h3>PDF বই নিন</h3><p>পুরো বইয়ে ৫টা গল্প, সর্বোচ্চ ১০টা ছবি ও একবার সংশোধন পাবেন।</p></li>
      </ol>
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
  return <section className="narrow panel sign-in-card">
    <img src="/icon.png" width="56" height="56" alt="" />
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
  return <section className="narrow panel checkout-card">
    <a href={'/create/' + draft.template} className="text-link">← প্রিভিউয়ে ফিরুন</a>
    <h1>পুরো বই অর্ডার করুন</h1>
    <div className="checkout-summary">
      <p>{templates[draft.template].name} <span>·</span> {draft.title || templates[draft.template].cover}</p>
      <p className="price">{money(config.price)} <span>ডিজিটাল PDF</span></p>
      <p>৫টা গল্প, ১০টা পর্যন্ত ছবি, একটি কভার ও একবার সংশোধন।</p>
    </div>
    <Alert error={error} />
    {db && (config.bankTransferEnabled || config.paymentUrl || config.merchantNumber) ? session ? <form onSubmit={async (event) => {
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
