import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { isTemplate, templateKeys, templates } from '../shared/book.ts';

function preview(body: object, origin = 'https://thekejak.example') {
  return new Request('https://thekejak.example/api/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(body),
  });
}

test('old storefront links redirect to Pages without carrying an OAuth code', async () => {
  const result = await worker.fetch(new Request('https://thekejak.murad-stepup.workers.dev/create/family?utm_campaign=family_reel_01&code=old-session'), {});
  assert.equal(result.status, 302);
  assert.equal(result.headers.get('location'), 'https://thekejak.pages.dev/create/family?utm_campaign=family_reel_01');
});

test('each template has one free prompt and four additional prompts', () => {
  assert.deepEqual(templateKeys, ['family', 'anniversary', 'farewell']);
  for (const key of templateKeys) assert.equal(templates[key].prompts.length, 5);
  assert.equal(isTemplate('toString'), false);
});

test('a text preview still works when AI is unavailable', async () => {
  const result = await worker.fetch(preview({ template: 'farewell', story: 'একদিন আমরা একসঙ্গে স্কুলে গিয়েছিলাম।' }), {
    AI: { run: async () => { throw new Error('Daily quota'); } },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { story: 'একদিন আমরা একসঙ্গে স্কুলে গিয়েছিলাম।' });
});

test('audio preview uses Bangla transcription and falls back to the transcript', async () => {
  const models: string[] = [];
  const result = await worker.fetch(preview({ template: 'anniversary', audio: 'QUJD' }), {
    AI: { run: async (model, input) => {
      models.push(model);
      if (model.includes('whisper')) {
        assert.equal(input.language, 'bn');
        return { text: 'আমাদের প্রথম দেখা ঢাকায়।' };
      }
      return {};
    } },
  });
  assert.deepEqual(await result.json(), { story: 'আমাদের প্রথম দেখা ঢাকায়।' });
  assert.equal(models.length, 2);
});

test('a blocked preview calls no AI and a cross-origin mutation is rejected', async () => {
  const limited = await worker.fetch(preview({ template: 'family', story: 'স্মৃতি' }), {
    PREVIEW_LIMIT: { limit: async () => ({ success: false }) },
    AI: { run: async () => { assert.fail('Blocked previews should not invoke AI'); } },
  });
  assert.equal(limited.status, 429);
  const crossOrigin = await worker.fetch(preview({ template: 'family', story: 'স্মৃতি' }, 'https://elsewhere.example'), {});
  assert.equal(crossOrigin.status, 403);
});

test('public config does not disclose the server key', async () => {
  const result = await worker.fetch(new Request('https://thekejak.example/api/config'), {
    SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    SUPABASE_SECRET_KEY: 'sb_secret_must_not_leak', BKASH_PAYMENT_URL: 'https://fake-bkash.com/invalid',
  });
  const body = await result.text();
  assert.ok(!body.includes('must_not_leak'));
  assert.equal(JSON.parse(body).paymentUrl, null);
});

test('merchant-number checkout works without a hosted payment link', async (t) => {
  const base = 'https://thekejak.example';
  const userId = '10000000-0000-4000-8000-000000000001';
  const orderId = '20000000-0000-4000-8000-000000000001';
  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    BKASH_MERCHANT_NUMBER: ' 01900000000 ',
  };
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, env.SUPABASE_URL);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: userId, is_anonymous: false });
    calls.push(url.pathname);
    const body = await request.json() as Record<string, unknown>;
    assert.equal(body.p_user_id, userId);
    if (url.pathname === '/rest/v1/rpc/create_storybook_order') {
      assert.equal(body.p_id, orderId);
      return Response.json(orderId);
    }
    assert.equal(body.p_order_id, orderId);
    assert.equal(body.p_txid, 'TESTBK123');
    return Response.json(null);
  });

  const config = await worker.fetch(new Request(base + '/api/config'), env);
  assert.deepEqual(await config.json(), {
    supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY,
    paymentUrl: null, merchantNumber: '01900000000', bankTransferEnabled: false, price: 1490,
  });

  const post = (path: string, body: object, settings = env) => worker.fetch(new Request(base + '/api/' + path, {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', Authorization: 'Bearer test-user' },
    body: JSON.stringify({ orderId, ...body }),
  }), settings);
  const checkout = { template: 'family', recipient: 'Test recipient', body: 'একটি স্মৃতি।' };
  const invalid = { ...env, BKASH_MERCHANT_NUMBER: '*247#' };
  assert.equal((await post('orders', checkout, invalid)).status, 503);
  assert.equal((await post('payments', { transactionId: 'testbk123' }, invalid)).status, 503);
  assert.equal((await post('orders', checkout)).status, 200);
  assert.equal((await post('payments', { transactionId: 'testbk123' })).status, 200);
  assert.deepEqual(calls, ['/rest/v1/rpc/create_storybook_order', '/rest/v1/rpc/claim_storybook_payment']);
});

test('bank transfer instructions are private and references work in checkout and admin verification', async (t) => {
  const base = 'https://thekejak.example';
  const orderId = '20000000-0000-4000-8000-000000000001';
  const owner = '10000000-0000-4000-8000-000000000001';
  const other = '10000000-0000-4000-8000-000000000002';
  const admin = '10000000-0000-4000-8000-000000000003';
  const bank = {
    bankName: 'Fixture Bank', accountName: 'Fixture business', accountNumber: '0000123456789',
    branch: 'Fixture branch', routingNumber: '000000000',
  };
  const env = {
    SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    SUPABASE_SECRET_KEY: 'sb_secret_test', BANK_TRANSFER_DETAILS: JSON.stringify(bank),
  };
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, env.SUPABASE_URL);
    const user = request.headers.get('Authorization')?.slice('Bearer '.length);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: user, is_anonymous: false });
    if (url.pathname === '/rest/v1/orders') {
      assert.equal(url.searchParams.get('id'), 'eq.' + orderId);
      assert.equal(url.searchParams.get('user_id'), 'eq.' + user);
      assert.equal(url.searchParams.get('status'), 'eq.pending_payment');
      return Response.json(user === owner ? [{ id: orderId }] : []);
    }
    if (url.pathname === '/rest/v1/rpc/is_storybook_admin') return Response.json(user === admin);
    const body = await request.json() as Record<string, unknown>;
    if (url.pathname === '/rest/v1/rpc/create_storybook_order') return Response.json(orderId);
    if (url.pathname === '/rest/v1/rpc/claim_storybook_payment') {
      assert.deepEqual(body, { p_user_id: owner, p_order_id: orderId, p_txid: 'BEFTN00987' });
      return Response.json(null);
    }
    assert.equal(url.pathname, '/rest/v1/rpc/verify_storybook_payment');
    assert.deepEqual(body, {
      p_order_id: orderId, p_admin_id: admin, p_transaction_id: 'BEFTN00987', p_amount_bdt: 1490,
    });
    return Response.json(null);
  });

  const config = (settings = env) => worker.fetch(new Request(base + '/api/config'), settings);
  const response = await config();
  const publicBody = await response.text();
  assert.deepEqual(JSON.parse(publicBody), {
    supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY,
    paymentUrl: null, merchantNumber: null, bankTransferEnabled: true, price: 1490,
  });
  assert.ok(!publicBody.includes(bank.accountNumber));

  const post = (path: string, user: string, body: object = {}, settings = env) => worker.fetch(new Request(base + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer ' + user } : {}) },
    body: JSON.stringify({ orderId, ...body }),
  }), settings);
  const checkout = { template: 'family', recipient: 'Test recipient', body: 'ব্যাংক পেমেন্টের নমুনা অর্ডার।' };
  const invalid = { ...env, BANK_TRANSFER_DETAILS: JSON.stringify({ ...bank, routingNumber: 'bad' }) };
  assert.equal((await post('orders', owner, checkout, invalid)).status, 503);
  assert.equal((await post('orders', owner, checkout)).status, 200);
  assert.equal((await post('payment-instructions', '')).status, 401);
  assert.equal((await post('payment-instructions', other)).status, 404);
  const instructions = await post('payment-instructions', owner);
  assert.equal(instructions.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await instructions.json(), bank);
  assert.equal((await post('payments', owner, { transactionId: 'beftn-00/987' })).status, 200);
  assert.equal((await post('admin/verify-payment', owner, { transactionId: 'BEFTN00987', amount: 1490 })).status, 403);
  assert.equal((await post('admin/verify-payment', admin, { transactionId: 'BEFTN 00-987', amount: 1490 })).status, 200);
});
