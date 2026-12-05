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
