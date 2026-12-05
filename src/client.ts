import type { SupabaseClient } from '@supabase/supabase-js';
import type { Template } from '../shared/book.ts';

export type Config = {
  supabaseUrl: string | null;
  supabaseKey: string | null;
  paymentUrl: string | null;
  merchantNumber: string | null;
  bankTransferEnabled: boolean;
  price: number;
};
export type Draft = { orderId: string; template: Template; title: string; body: string; photo?: File; campaign: string };
const draftKey = 'current-book';

function openDrafts(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('thekejak-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadDraft(orderId?: string): Promise<Draft | undefined> {
  const db = await openDrafts();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('drafts').objectStore('drafts').get(orderId ?? draftKey);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function saveDraft(draft: Draft) {
  const db = await openDrafts();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite');
      const store = transaction.objectStore('drafts');
      store.put(draft, draftKey);
      store.put(draft, draft.orderId);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function clearDraft(orderId: string) {
  const db = await openDrafts();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite');
      const store = transaction.objectStore('drafts');
      store.delete(orderId);
      const read = store.get(draftKey);
      read.onsuccess = () => { if (read.result?.orderId === orderId) store.delete(draftKey); };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function api<T>(path: string, input?: object, supabase?: SupabaseClient): Promise<T> {
  const headers: Record<string, string> = {};
  if (input) headers['Content-Type'] = 'application/json';
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw new Error('আগে সাইন ইন করুন।');
    headers.Authorization = 'Bearer ' + data.session.access_token;
  }
  const response = await fetch('/api/' + path, {
    method: input ? 'POST' : 'GET', headers, body: input ? JSON.stringify(input) : undefined,
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    const detail = body && typeof body === 'object' && 'error' in body ? body.error : undefined;
    throw new Error(typeof detail === 'string' ? detail : 'আবার চেষ্টা করুন।');
  }
  return body as T;
}

export const message = (cause: unknown, fallback = 'আবার চেষ্টা করুন।') => cause instanceof Error ? cause.message : fallback;
export const money = (value: number) => '৳' + new Intl.NumberFormat('bn-BD').format(value);

export async function openFile(supabase: SupabaseClient, bucket: string, key: string, filename?: string) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(key, 120, filename ? { download: filename } : {});
  if (error || !data?.signedUrl) throw new Error('ফাইলটি পাওয়া যায়নি বা এখনো প্রস্তুত হয়নি।');
  window.location.assign(data.signedUrl);
}
