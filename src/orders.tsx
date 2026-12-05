import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BOOK_STORIES, statusText, templates, type Asset, type BankTransferDetails, type Order, type OrderDetail, type Story } from '../shared/book';
import { api, clearDraft, loadDraft, message, money, openFile, type Config, type Draft } from './client';
import { Alert } from './app';

const detailColumns = 'id,template,recipient_name,gift_from,amount_bdt,status,revision_note,created_at,stories(*),assets(*),payments(transaction_id,verified_at,verified_amount_bdt),book_versions(id,kind,version_no,object_key)';
const listColumns = 'id,template,recipient_name,gift_from,amount_bdt,status,revision_note,created_at';

export function Orders({ db, admin }: { db: SupabaseClient; admin: boolean }) {
  const [rows, setRows] = useState<Order[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    (async () => {
      if (admin) {
        const result = await db.rpc('is_storybook_admin');
        if (result.error || result.data !== true) throw new Error('Admin-এর অনুমতি প্রয়োজন।');
      }
      const { data, error } = await db.from('orders').select(listColumns).order('created_at', { ascending: false });
      if (error) throw new Error('অর্ডারের তালিকা খোলা যায়নি।');
      if (active) setRows(data as Order[]);
    })().catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [db, admin]);
  return <section className="content account">
    <div className="account-heading"><h1>{admin ? 'অর্ডার পরিচালনা' : 'আমার বই'}</h1>
      <button className="button secondary" type="button" onClick={async () => {
        const result = await db.auth.signOut();
        if (result.error) setError('সাইন আউট করা যায়নি।'); else window.location.assign('/');
      }}>সাইন আউট</button>
    </div>
    <Alert error={error} />
    {!admin && rows && rows.length > 0 && <a className="button secondary" href="/#templates">আরেকটি বই বানান</a>}
    {!error && !rows && <p role="status">অর্ডার খোলা হচ্ছে…</p>}
    {rows?.length === 0 && <div className="panel"><p>এখনো কোনো অর্ডার নেই।</p>{!admin && <a className="button primary" href="/#templates">প্রথম পাতা বানান</a>}</div>}
    <div className="order-list">{rows?.map(row => <a className="order-row" key={row.id} href={(admin ? '/admin' : '') + '/orders/' + row.id}>
      <div><strong>{row.recipient_name}</strong><p>{templates[row.template].name} · {money(row.amount_bdt)}</p></div>
      <span className="status">{statusText[row.status]}</span>
    </a>)}</div>
  </section>;
}

async function customerFiles(db: SupabaseClient, assets: Asset[]) {
  const byBucket = new Map<string, Asset[]>();
  assets.forEach(asset => byBucket.set(asset.bucket_id, [...(byBucket.get(asset.bucket_id) ?? []), asset]));
  const sets = await Promise.all([...byBucket].map(async ([bucket, group]) => {
    const { data, error } = await db.storage.from(bucket).createSignedUrls(group.map(asset => asset.object_key), 30);
    if (error) throw new Error('ফাইলের তালিকা খোলা যায়নি। আবার চেষ্টা করুন।');
    const found = new Set(data?.filter(item => item.signedUrl && !item.error).map(item => item.path));
    return group.filter(asset => found.has(asset.object_key));
  }));
  return sets.flat();
}

function StoryEditor({ db, order, position, story, files, firstPhoto, reload }: {
  db: SupabaseClient; order: OrderDetail; position: number; story?: Story; files: Asset[]; firstPhoto?: File; reload: () => Promise<void>;
}) {
  const [title, setTitle] = useState(story?.title ?? '');
  const [body, setBody] = useState(story?.body ?? '');
  const [contributor, setContributor] = useState(story?.contributor_name ?? '');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  async function upload(kind: Asset['kind'], slot: number, file?: File) {
    if (!file) return;
    setError(''); setInfo(''); setBusy(true);
    try {
      const expected = kind === 'photo' ? ['image/jpeg', 'image/png', 'image/webp'] : ['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav'];
      const contentType = file.type.split(';')[0] || (/\.m4a$/i.test(file.name) ? 'audio/mp4' : '');
      const sizeLimit = (kind === 'photo' ? 2 : 8) * 1024 * 1024;
      if (!expected.includes(contentType) || file.size > sizeLimit || !file.size) throw new Error('ফাইলের ধরন বা আকার ঠিক করুন।');
      const { data } = await api<{ data: Asset }>('assets', { orderId: order.id, position, kind, slot }, db);
      const result = await db.storage.from(data.bucket_id).upload(data.object_key, file, { upsert: false, contentType });
      if (result.error) throw new Error('ফাইল আপলোড হয়নি। আবার চেষ্টা করুন।');
      await reload(); setInfo('ফাইল যোগ হয়েছে।');
    } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }

  const media = (kind: Asset['kind'], slot: number, label: string) => {
    const saved = files.find(asset => asset.kind === kind && asset.slot === slot);
    return <div className="file-line" key={kind + slot}>
      {saved ? <>
        <button type="button" className="text-link" onClick={() => openFile(db, saved.bucket_id, saved.object_key).catch(cause => setError(message(cause)))}>{label} দেখুন</button>
        <button type="button" className="text-link" disabled={busy} onClick={async () => {
          setError(''); setBusy(true);
          try {
            const result = await db.storage.from(saved.bucket_id).remove([saved.object_key]);
            if (result.error || !result.data?.length) throw new Error('ফাইল সরানো যায়নি।');
            await reload(); setInfo('ফাইল সরানো হয়েছে।');
          } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
        }}>সরান</button>
      </> : <label className="upload compact">{label}
        <input type="file" disabled={busy} accept={kind === 'photo' ? 'image/jpeg,image/png,image/webp' : 'audio/*,.m4a'}
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void upload(kind, slot, file); }} />
      </label>}
      {firstPhoto && kind === 'photo' && slot === 1 && !saved &&
        <button className="button secondary" type="button" disabled={busy} onClick={() => upload('photo', 1, firstPhoto)}>প্রিভিউয়ের ছবিটি যোগ করুন</button>}
    </div>;
  };

  return <details className="story-editor" open={position === 1 ? true : undefined}>
    <summary>{templates[order.template].prompts[position - 1]} <span>{story?.body?.trim() || files.some(asset => asset.kind === 'audio' && asset.slot === position) ? 'যোগ হয়েছে' : 'গল্প দিন'}</span></summary>
    <div className="story-editor-body">
      <form onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError(''); setInfo('');
        try { await api('stories', { orderId: order.id, position, title, body, contributor }, db); await reload(); setInfo('গল্প সেভ হয়েছে।'); }
        catch (cause) { setError(message(cause)); } finally { setBusy(false); }
      }}>
        {order.template === 'farewell' && <label>কার বার্তা?<input value={contributor} onChange={e => setContributor(e.target.value)} maxLength={120} /></label>}
        <label>শিরোনাম<input value={title} onChange={e => setTitle(e.target.value)} maxLength={160} /></label>
        <label>গল্প<textarea value={body} onChange={e => setBody(e.target.value)} rows={4} maxLength={8000} /></label>
        <button type="submit" className="button secondary" disabled={busy}>গল্প সেভ করুন</button>
      </form>
      <div className="media-grid">
        {media('audio', position, 'ভয়েস নোট')}
        {media('photo', position * 2 - 1, 'প্রথম ছবি')}
        {media('photo', position * 2, 'দ্বিতীয় ছবি')}
      </div>
      <Alert error={error} />{info && <p role="status">{info}</p>}
    </div>
  </details>;
}

export function OrderPage({ db, orderId, config, admin }: { db: SupabaseClient; orderId: string; config: Config; admin: boolean }) {
  const [order, setOrder] = useState<OrderDetail>();
  const [draft, setDraft] = useState<Draft>();
  const [files, setFiles] = useState<Asset[]>([]);
  const [bankAccount, setBankAccount] = useState<BankTransferDetails | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function reload() {
    if (admin) {
      const result = await db.rpc('is_storybook_admin');
      if (result.error || result.data !== true) throw new Error('Admin-এর অনুমতি প্রয়োজন।');
    }
    const { data, error } = await db.from('orders').select(detailColumns).eq('id', orderId).maybeSingle();
    if (error || !data) throw new Error('এই অর্ডারটি পাওয়া যায়নি।');
    const orderData = { ...data, payments: Array.isArray(data.payments) ? data.payments : data.payments ? [data.payments] : [] } as OrderDetail;
    const needsBankAccount = !admin && config.bankTransferEnabled && orderData.status === 'pending_payment';
    const [available, account] = await Promise.all([
      customerFiles(db, orderData.assets),
      needsBankAccount ? api<BankTransferDetails>('payment-instructions', { orderId }, db) : null,
    ]);
    setOrder(orderData); setFiles(available); setBankAccount(account);
  }

  useEffect(() => {
    reload().catch(cause => setError(message(cause)));
    if (!admin) loadDraft(orderId).then(saved => setDraft(saved)).catch(() => {});
  }, [db, orderId, admin, config.bankTransferEnabled]);

  async function action(path: string, values: object = {}) {
    setBusy(true); setError('');
    try { await api(path, { orderId, ...values }, db); await reload(); return true; }
    catch (cause) { setError(message(cause)); return false; }
    finally { setBusy(false); }
  }

  if (!order) return <section className="narrow panel">{error ? <Alert error={error} /> : <p role="status">অর্ডার খোলা হচ্ছে…</p>}</section>;
  const payment = order.payments[0];
  const orderReference = order.id.slice(0, 8).toUpperCase();
  const canSubmitPayment = bankAccount || config.paymentUrl || config.merchantNumber;
  const latest = order.book_versions.filter(book => book.kind === 'draft').sort((a, b) => b.version_no - a.version_no)[0];
  const final = order.book_versions.find(book => book.kind === 'final');
  const pdf = (key: string, name: string) => openFile(db, 'book-pdfs', key, name).catch(cause => setError(message(cause)));
  const count = order.stories.filter(story => story.body?.trim() || files.some(asset => asset.kind === 'audio' && asset.story_position === story.position)).length;

  async function publish(file: File, kind: 'draft' | 'final') {
    const prefix = orderId + '/' + kind + '/';
    const key = prefix + crypto.randomUUID() + '.pdf';
    setBusy(true); setError('');
    try {
      if (file.type !== 'application/pdf' || file.size > 15 * 1024 * 1024 || !file.size) throw new Error('১৫ MiB-এর মধ্যে PDF দিন।');
      const put = await db.storage.from('book-pdfs').upload(key, file, { contentType: 'application/pdf', upsert: false });
      if (put.error) throw new Error('PDF আপলোড হয়নি।');
      await api('admin/publish', { orderId, kind, objectKey: key }, db);
      await reload();
    } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }

  return <section className="content account">
    <a href={admin ? '/admin' : '/orders'} className="text-link">← {admin ? 'অর্ডার তালিকা' : 'আমার বই'}</a>
    <div className="account-heading"><div><h1>{order.recipient_name}</h1><p>{templates[order.template].name}{order.gift_from ? ' · ' + order.gift_from : ''}</p></div>
      <span className="status">{statusText[order.status]}</span>
    </div>
    <Alert error={error} />
    {order.status === 'pending_payment' && (
      <div className="panel">
        <h2>{admin ? 'পেমেন্ট যাচাই' : 'পেমেন্ট দিন'}</h2>
        <p>বইয়ের দাম <strong>{money(order.amount_bdt)}</strong></p>
        {admin ? payment ? <form onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void action('admin/verify-payment', { transactionId: values.get('transactionId'), amount: Number(values.get('amount')) });
        }}>
          <p>কাস্টমারের পেমেন্ট রেফারেন্স <strong>{payment.transaction_id}</strong></p>
          <p>প্রযোজ্য ব্যাংক স্টেটমেন্ট বা নিজের bKash পেমেন্ট রেকর্ডে জমা হওয়া টাকা ও রেফারেন্স মিলিয়ে দিন। অর্ডার রেফারেন্স <strong dir="ltr">{orderReference}</strong>।</p>
          <label>পেমেন্ট রেফারেন্স বা TrxID<input name="transactionId" required maxLength={80} /></label>
          <label>প্রাপ্ত টাকা<input name="amount" type="number" min={1} required /></label>
          <button className="button primary" disabled={busy}>পেমেন্ট নিশ্চিত করুন</button>
        </form> : <p>কাস্টমারের পেমেন্ট রেফারেন্স জমা দেওয়ার অপেক্ষা।</p>
          : <>
            {bankAccount ? <>
                <p>আপনার ব্যাংকের অ্যাপ থেকে নিচের অ্যাকাউন্টে <strong>{money(order.amount_bdt)}</strong> পাঠান। ট্রান্সফারের রেফারেন্স বা মন্তব্যে <strong dir="ltr">{orderReference}</strong> লিখুন।</p>
                <ul>
                  <li>ব্যাংক <strong>{bankAccount.bankName}</strong></li>
                  <li>শাখা <strong>{bankAccount.branch}</strong></li>
                  <li>অ্যাকাউন্টের নাম <strong>{bankAccount.accountName}</strong></li>
                  <li>অ্যাকাউন্ট নম্বর <strong dir="ltr">{bankAccount.accountNumber}</strong></li>
                  <li>রাউটিং নম্বর <strong dir="ltr">{bankAccount.routingNumber}</strong></li>
                </ul>
                <p>ট্রান্সফার শেষ হলে ব্যাংকের রসিদে দেওয়া ট্রানজ্যাকশন আইডি নিচে জমা দিন।</p>
              </> : config.paymentUrl ? <a className="button primary" href={config.paymentUrl} target="_blank" rel="noopener noreferrer">bKash-এ পেমেন্ট দিন ↗</a>
              : config.merchantNumber ? <>
                <p>bKash অ্যাপ থেকে <strong>Payment</strong> বা <strong>*247#</strong> থেকে <strong>Merchant Payment</strong> বেছে নিন।</p>
                <p>মার্চেন্ট নম্বর <strong dir="ltr">{config.merchantNumber}</strong></p>
                <p>প্রাপকের নাম মিলিয়ে নিন। রেফারেন্স চাইলে <strong dir="ltr">{orderReference}</strong> দিন।</p>
              </> : <p>পেমেন্ট এখনো চালু হয়নি।</p>}
            {payment && <p role="status">পেমেন্ট রেফারেন্স জমা হয়েছে। পেমেন্ট যাচাইয়ের পর গল্প যোগ করতে পারবেন।</p>}
            {canSubmitPayment && <form onSubmit={event => {
              event.preventDefault(); const values = new FormData(event.currentTarget);
              void action('payments', { transactionId: values.get('transactionId') });
            }}>
              <label>{bankAccount ? 'ব্যাংকের ট্রানজ্যাকশন আইডি' : 'bKash ট্রানজ্যাকশন আইডি'}
                <input name="transactionId" required minLength={6} maxLength={bankAccount ? 80 : 40} defaultValue={payment?.transaction_id} autoCapitalize="characters" />
              </label>
              <button className="button secondary" disabled={busy}>রেফারেন্স জমা দিন</button>
            </form>}
            <button type="button" className="text-link" onClick={() => reload().catch(cause => setError(message(cause)))}>স্ট্যাটাস আবার দেখুন</button>
          </>}
      </div>
    )}
    {!admin && order.status === 'collecting' && <>
      <div className="section-title"><h2>বইয়ের গল্পগুলো</h2><p>{new Intl.NumberFormat('bn-BD').format(count)} / ৫ গল্প যোগ হয়েছে। লেখা বা ভয়েস নোট দিতে পারেন।</p></div>
      {Array.from({ length: BOOK_STORIES }, (_, index) => <StoryEditor key={index} db={db} order={order}
        position={index + 1} story={order.stories.find(story => story.position === index + 1)}
        files={files} firstPhoto={index === 0 ? draft?.photo : undefined} reload={reload} />)}
      <button className="button primary submit-book" type="button" disabled={busy || count !== BOOK_STORIES} onClick={async () => {
        if (await action('submit')) await clearDraft(orderId).catch(() => {});
      }}>বই বানানোর জন্য পাঠান</button>
    </>}
    {admin && order.stories.length > 0 && <div className="panel source-material">
      <h2>জমা দেওয়া গল্প ও ফাইল</h2>
      {[...order.stories].sort((a, b) => a.position - b.position).map(story => <article key={story.position}>
        <h3>{story.title || templates[order.template].prompts[story.position - 1]}</h3>
        {story.contributor_name && <small>{story.contributor_name}</small>}
        {story.body && <p className="story-text">{story.body}</p>}
        {files.filter(file => file.story_position === story.position).map(file => <button type="button" key={file.id} className="text-link" onClick={() => openFile(db, file.bucket_id, file.object_key).catch(cause => setError(message(cause)))}>{file.kind === 'photo' ? 'ছবি' : 'ভয়েস'} {file.slot}</button>)}
      </article>)}
    </div>}
    {order.revision_note && <div className="panel"><h2>সংশোধনের অনুরোধ</h2><p className="story-text">{order.revision_note}</p></div>}
    {admin && ['submitted', 'revision_requested', 'approved'].includes(order.status) && <div className="panel">
      <form onSubmit={event => {
        event.preventDefault();
        const file = new FormData(event.currentTarget).get('pdf');
        if (file instanceof File) void publish(file, order.status === 'approved' ? 'final' : 'draft');
      }}>
        <label>{order.status === 'approved' ? 'ফাইনাল PDF' : 'খসড়া PDF'}
          <input type="file" name="pdf" accept="application/pdf,.pdf" required /></label>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'প্রকাশ হচ্ছে…' : 'PDF প্রকাশ করুন'}</button>
      </form>
    </div>}
    {latest && <div className="panel">
      <h2>বইয়ের খসড়া</h2><button className="button secondary" type="button" onClick={() => pdf(latest.object_key, 'thekejak-draft.pdf')}>খসড়া PDF ডাউনলোড</button>
      {!admin && order.status === 'draft_ready' && <>
        <button type="button" className="button primary inline" disabled={busy} onClick={() => action('review', { bookId: latest.id, decision: 'approve' })}>বই অনুমোদন করুন</button>
        {!order.revision_note && <form onSubmit={event => {
          event.preventDefault(); const data = new FormData(event.currentTarget);
          void action('review', { bookId: latest.id, decision: 'revise', note: data.get('note') });
        }}><label>কোন পাতায় কী পরিবর্তন চাইছেন?<textarea name="note" rows={3} maxLength={2000} required /></label>
          <button className="button secondary" type="submit" disabled={busy}>সংশোধন পাঠান</button>
        </form>}
      </>}
    </div>}
    {final && order.status === 'delivered' && <div className="panel"><h2>আপনার বই প্রস্তুত</h2>
      <button type="button" className="button primary" onClick={() => pdf(final.object_key, 'thekejak-book.pdf')}>ফাইনাল PDF ডাউনলোড</button>
    </div>}
    {order.status !== 'pending_payment' && <button type="button" className="text-link" onClick={() => reload().catch(cause => setError(message(cause)))}>স্ট্যাটাস আবার দেখুন</button>}
  </section>;
}
