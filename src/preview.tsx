import { useEffect, useRef, useState } from 'react';
import { templateKeys, templates, type Template } from '../shared/book';
import { api, loadDraft, message, saveDraft, type Draft } from './client';
import { Alert } from './app';

const maxAudio = 2 * 1024 * 1024;

function asBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('অডিওটি পড়া যায়নি।'));
    reader.readAsDataURL(file);
  });
}

export function Preview({ template }: { template: Template }) {
  const style = templates[template];
  const [story, setStory] = useState('');
  const [title, setTitle] = useState<string>(style.cover);
  const [draftId, setDraftId] = useState<string>(() => crypto.randomUUID());
  const [campaign, setCampaign] = useState(() => new URLSearchParams(window.location.search).get('utm_campaign')?.slice(0, 120) ?? '');
  const [photo, setPhoto] = useState<File>();
  const [photoUrl, setPhotoUrl] = useState<string>();
  const [audio, setAudio] = useState<File>();
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState(false);
  const [mode, setMode] = useState<'text' | 'audio'>('text');
  const recorder = useRef<MediaRecorder>(null);
  const stream = useRef<MediaStream>(null);
  const timeout = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(true);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    loadDraft().then(draft => {
      if (active && draft?.template === template) {
        setDraftId(draft.orderId); setTitle(draft.title); setStory(draft.body);
        setOutput(draft.body); setPhoto(draft.photo); setCampaign(old => old || draft.campaign); setRestored(true);
      }
    }).catch(() => {});
    return () => {
      active = false;
      mounted.current = false;
      clearTimeout(timeout.current);
      stream.current?.getTracks().forEach(track => track.stop());
    };
  }, [template]);

  useEffect(() => {
    if (!photo) { setPhotoUrl(undefined); return; }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function record() {
    if (recording) { recorder.current?.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError('অডিও আপলোড করুন, অথবা গল্পটি লিখুন।'); return;
    }
    setError('');
    setBusy(true);
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) { mic.getTracks().forEach(track => track.stop()); return; }
      stream.current = mic;
      const audioRecorder = new MediaRecorder(mic);
      recorder.current = audioRecorder;
      const chunks: Blob[] = [];
      audioRecorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      audioRecorder.onstop = () => {
        clearTimeout(timeout.current);
        mic.getTracks().forEach(track => track.stop());
        if (!mounted.current) return;
        const codec = audioRecorder.mimeType.split(';')[0] || 'audio/webm';
        const blob = new File(chunks, 'voice-note', { type: codec });
        if (blob.size > maxAudio) setError('রেকর্ডিংটি ২ MiB-এর বেশি। আরেকটু ছোট করে রেকর্ড করুন।');
        else if (blob.size) setAudio(blob);
        setRecording(false);
      };
      audioRecorder.start();
      setAudio(undefined); setRecording(true);
      timeout.current = setTimeout(() => { if (audioRecorder.state === 'recording') audioRecorder.stop(); }, 60_000);
    } catch {
      stream.current?.getTracks().forEach(track => track.stop());
      if (mounted.current) setError('মাইক্রোফোন চালু করা যায়নি। অডিও আপলোড করুন বা গল্পটি লিখুন।');
    } finally { if (mounted.current) setBusy(false); }
  }

  async function generate() {
    setError('');
    setBusy(true);
    try {
      if (mode === 'text' && !story.trim()) throw new Error('আগে গল্পটি লিখুন।');
      if (mode === 'audio' && !audio) throw new Error('আগে একটি ভয়েস নোট দিন।');
      const result = await api<{ story: string }>('preview', {
        template, story: mode === 'text' ? story : undefined, audio: mode === 'audio' && audio ? await asBase64(audio) : undefined,
      });
      setOutput(result.story);
      revealPreview();
    } catch (cause) {
      if (mode === 'text' && story.trim()) {
        setOutput(story.trim());
        revealPreview();
      } else setError(message(cause));
    } finally { setBusy(false); }
  }

  function revealPreview() {
    const heading = previewHeading.current;
    if (heading && window.matchMedia('(max-width: 820px)').matches) {
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  }

  async function checkout() {
    setError(''); setBusy(true);
    try {
      const draft: Draft = { orderId: draftId, template, title: title.trim() || style.cover, body: output.trim(), photo, campaign };
      if (!draft.body) throw new Error('প্রথম পাতায় একটু গল্প লিখুন।');
      await saveDraft(draft);
      window.location.assign('/checkout');
    } catch (cause) {
      setError(message(cause, 'এই ব্রাউজারে প্রিভিউ সেভ করা যায়নি।')); setBusy(false);
    }
  }

  return <section className="content create">
    <div className="workspace-heading">
      <a className="text-link" href="/#templates">← সব টেমপ্লেট</a>
      <h1>আপনার প্রথম পাতা</h1>
    </div>
    <nav className="template-tabs" aria-label="বইয়ের টেমপ্লেট">{templateKeys.map(key => {
      const next = new URLSearchParams();
      if (campaign) next.set('utm_campaign', campaign);
      return <a key={key} href={'/create/' + key + (campaign ? '?' + next : '')} aria-current={key === template ? 'page' : undefined}>{templates[key].name}</a>;
    })}</nav>
    <div className="workspace-grid">
      <div className="panel editor">
        <h2>{style.prompts[0]}</h2>
        <p>আপনার মতো করে গল্পটি বলুন। একটি ছবি যোগ করতে পারেন।</p>
        {restored && <button className="text-link" type="button" disabled={busy || recording} onClick={() => {
          setRestored(false); setDraftId(crypto.randomUUID()); setTitle(style.cover);
          setStory(''); setOutput(''); setPhoto(undefined); setAudio(undefined); setError(''); setMode('text');
          if (photoInput.current) photoInput.current.value = '';
        }}>নতুন গল্প শুরু করুন</button>}
        <label className="upload">ছবি যোগ করুন <span>ঐচ্ছিক · সর্বোচ্চ ২ MiB</span>
          <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
            const file = event.target.files?.[0];
            setError('');
            if (file && (file.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
              setError('২ MiB-এর মধ্যে JPG, PNG বা WebP ছবি দিন।');
              event.target.value = '';
              setPhoto(undefined);
              return;
            }
            setPhoto(file);
          }} />
        </label>
        {photo && <button className="text-link" type="button" onClick={() => {
          setPhoto(undefined);
          if (photoInput.current) photoInput.current.value = '';
        }}>ছবি সরান</button>}
        <fieldset className="mode"><legend>গল্প কীভাবে দেবেন?</legend>
          <button type="button" aria-pressed={mode === 'text'} disabled={recording} onClick={() => setMode('text')}>লিখে</button>
          <button type="button" aria-pressed={mode === 'audio'} onClick={() => setMode('audio')}>ভয়েসে</button>
        </fieldset>
        {mode === 'text' ? <label>আপনার গল্প<textarea rows={6} maxLength={8000} value={story} onChange={e => setStory(e.target.value)} placeholder="ছবিটা তোলা হয়েছিল আমাদের গ্রামের বাড়িতে…" /></label>
          : <div>
            <button className="button secondary record-button" type="button" onClick={record} disabled={busy}>{recording ? 'রেকর্ডিং শেষ করুন' : 'ভয়েস রেকর্ড করুন'}</button>
            <label className="upload">অথবা অডিও আপলোড করুন <span>৬০ সেকেন্ডের ক্লিপ · সর্বোচ্চ ২ MiB</span>
              <input type="file" accept="audio/*,.m4a,.webm" disabled={recording} onChange={e => {
                const file = e.target.files?.[0]; setError('');
                if (file && file.size > maxAudio) { setError('২ MiB-এর মধ্যে একটি অডিও ক্লিপ দিন।'); return; }
                setAudio(file);
              }} />
            </label>
            {audio && <p role="status">অডিও প্রস্তুত।</p>}
          </div>}
        <Alert error={error} />
        <button className="button primary preview-submit" type="button" onClick={generate} disabled={busy || recording || !(mode === 'text' ? story.trim() : audio)}>
          {busy ? 'অপেক্ষা করুন…' : output ? 'প্রিভিউ আবার বানান' : 'প্রিভিউ বানান'} <span aria-hidden="true">→</span>
        </button>
      </div>
      <section className="preview-side" aria-labelledby="page-preview-title">
        <h2 id="page-preview-title" ref={previewHeading} tabIndex={-1}>পাতার প্রিভিউ</h2>
        <div className="preview-stage">
          <article className={'book-preview ' + style.mood}>
            {photoUrl && <img src={photoUrl} alt="আপনার গল্পের জন্য নির্বাচিত ছবি" />}
            <h3>{title || style.cover}</h3>
            <p>{output || 'প্রিভিউ বানালে আপনার গল্প এখানে দেখা যাবে।'}</p>
          </article>
        </div>
        {output && <div className="preview-actions">
          <details className="preview-edit">
            <summary>লেখা ও শিরোনাম সম্পাদনা</summary>
            <label>পাতার শিরোনাম<input value={title} maxLength={160} onChange={e => setTitle(e.target.value)} /></label>
            <label>গল্প সম্পাদনা করুন<textarea value={output} rows={4} maxLength={8000} onChange={e => setOutput(e.target.value)} /></label>
          </details>
          <button className="button primary" type="button" disabled={busy || recording || !output.trim()} onClick={checkout}>পুরো বই বানান <span aria-hidden="true">→</span></button>
        </div>}
      </section>
    </div>
  </section>;
}
