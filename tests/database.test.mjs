import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const owner = '10000000-0000-0000-0000-000000000001';
const other = '10000000-0000-0000-0000-000000000002';
const admin = '10000000-0000-0000-0000-000000000003';
const order = '20000000-0000-0000-0000-000000000001';
const otherOrder = '20000000-0000-0000-0000-000000000002';
const asset = '30000000-0000-0000-0000-000000000001';
const otherAsset = '30000000-0000-0000-0000-000000000002';
const photoKey = order + '/' + asset;
const otherKey = otherOrder + '/' + otherAsset;
const draftKey = order + '/draft/first.pdf';
const finalKey = order + '/final/book.pdf';

await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (bucket_id text not null references storage.buckets(id),
    name text not null, primary key(bucket_id, name));
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
  alter table storage.objects enable row level security;
`);
await db.exec(await readFile('supabase/migrations/202612050001_initial.sql','utf8'));
await db.exec(await readFile('supabase/migrations/202612050002_mvp_workflow.sql','utf8'));

async function as(role, uid = '') {
  await db.exec('reset role; set role ' + role);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
}

async function count(table, expected) {
  const result = await db.query('select count(*)::integer as count from ' + table);
  assert.equal(result.rows[0].count, expected, table);
}

async function status(expected) {
  const r = await db.query('select status from public.orders where id = $1', [order]);
  assert.equal(r.rows[0]?.status, expected);
}

async function put(bucket, key) {
  await db.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, key]);
}

await db.query("insert into auth.users (id) values ($1), ($2), ($3)", [owner, other, admin]);
await db.query("insert into private.storybook_admins (user_id) values ($1)", [admin]);
const buckets = await db.query('select id, public, file_size_limit from storage.buckets order by id');
assert.deepEqual(buckets.rows.map(row => [row.id, row.public, Number(row.file_size_limit)]),
  [['book-pdfs', false, 15728640], ['story-audio', false, 8388608], ['story-photos', false, 2097152]]);

await as('service_role');
await db.query("insert into public.orders (id, user_id, template, recipient_name) values ($1, $2, 'family', 'Owner'), ($3, $4, 'farewell', 'Other')", [order,owner,otherOrder,other]);
await db.query("insert into public.stories (order_id,position,body) values ($1,1,'Golpo'),($2,1,'Other story')", [order,otherOrder]);
await db.query("insert into public.assets (id,order_id,kind,slot,story_position) values ($1,$2,'photo',1,1), ($3,$4,'photo',1,1)", [asset,order,otherAsset,otherOrder]);
await db.query("insert into public.payments (order_id,transaction_id) values ($1,'BKASH00001'),($2,'BKASH00001')", [order,otherOrder]);
await assert.rejects(db.query("insert into public.assets (order_id,kind,slot) values ($1,'photo',11)", [order]), {code:'23514'});
await assert.rejects(db.query("insert into public.assets (order_id,kind,slot,story_position) values ($1,'audio',2,1)", [order]), {code:'23514'});

await as('anon');
await assert.rejects(db.query('select * from public.orders'), {code:'42501'});
await count('storage.objects', 0);

await as('authenticated', owner);
await count('public.orders', 1);
await count('public.stories', 1);
await count('public.assets', 1);
await count('public.payments', 1);
assert.equal((await db.query('select public.is_storybook_admin() as ok')).rows[0].ok, false);
await assert.rejects(db.query("update public.orders set status = 'collecting'"), {code:'42501'});
await assert.rejects(db.query("select public.verify_storybook_payment($1,$2,'BKASH00001',1490)", [order,admin]), {code:'42501'});
await assert.rejects(put('story-photos',photoKey), {code:'42501'});

await as('service_role');
await assert.rejects(db.query("select public.verify_storybook_payment($1,$2,'BKASH00001',1490)", [order,owner]), {code:'42501'});
await assert.rejects(db.query("select public.verify_storybook_payment($1,$2,'BKASH00001',1400)", [order,admin]), /does not match/);
await status('pending_payment');
await db.query("select public.verify_storybook_payment($1,$2,'bkash00001',1490)", [order,admin]);
await db.query("select public.verify_storybook_payment($1,$2,'BKASH00001',1490)", [order,admin]);
await assert.rejects(db.query("select public.verify_storybook_payment($1,$2,'BKASH00001',1490)", [otherOrder,admin]), {code:'23505'});
await status('collecting');

await as('authenticated', owner);
await put('story-photos',photoKey);
await count('storage.objects', 1);
await assert.rejects(put('story-audio',photoKey), {code:'42501'});
await assert.rejects(put('story-photos',otherKey), {code:'42501'});
await assert.rejects(put('story-photos',order + '/unreserved'), {code:'42501'});
await assert.rejects(put('book-pdfs',draftKey), {code:'42501'});
await db.query("delete from storage.objects where bucket_id = 'story-photos' and name = $1", [photoKey]);
await count('storage.objects', 0);
await put('story-photos', photoKey);

await as('authenticated', other);
await count('storage.objects', 0);
await count('public.orders', 1);

await as('service_role');
await assert.rejects(db.query('select public.submit_storybook_order($1,$2)', [owner,order]), /five stories/);
await assert.rejects(db.query("select public.save_storybook_story($1,$2,2::smallint,null,'গল্প',null)", [other,order]), /not collecting/);
for (const position of [2,3,4,5]) {
  await db.query("select public.save_storybook_story($1,$2,$3::smallint,null,'গল্প',null)", [owner,order,position]);
}
await db.query('select public.submit_storybook_order($1,$2)', [owner,order]);
await status('submitted');
await as('authenticated', owner);
await db.query("delete from storage.objects where bucket_id = 'story-photos' and name = $1", [photoKey]);
await count('storage.objects', 1);
await as('service_role');
await assert.rejects(db.query("select public.publish_storybook_pdf($1,$2,'draft',$3)", [order,admin,draftKey]), /Upload the PDF/);

await as('authenticated', admin);
await count('public.orders', 2);
assert.equal((await db.query('select public.is_storybook_admin() as ok')).rows[0].ok, true);
await put('book-pdfs',draftKey);
await assert.rejects(put('book-pdfs',finalKey), {code:'42501'});

await as('authenticated', owner);
await count('public.book_versions', 0);
await count('storage.objects', 1);

await as('service_role');
const pub = await db.query("select public.publish_storybook_pdf($1,$2,'draft',$3) as version_id", [order,admin,draftKey]);
const retried = await db.query("select public.publish_storybook_pdf($1,$2,'draft',$3) as version_id", [order,admin,draftKey]);
assert.equal(pub.rows[0].version_id, retried.rows[0].version_id);
await status('draft_ready');

await as('authenticated', owner);
await count('public.book_versions',1);
await count('storage.objects',2);

await as('authenticated', other);
await count('public.book_versions',0);
await count('storage.objects',0);

await as('service_role');
await assert.rejects(db.query("select public.review_storybook_draft($1,$2,$3,'approve',null)", [other,order,pub.rows[0].version_id]), /No published draft/);
await db.query("select public.review_storybook_draft($1,$2,$3,'approve',null)", [owner,order,pub.rows[0].version_id]);
await status('approved');
await as('authenticated', admin);
await put('book-pdfs',finalKey);
await as('authenticated', owner);
await count('public.book_versions',1);
await count('storage.objects',2);

await as('service_role');
await db.query("select public.publish_storybook_pdf($1,$2,'final',$3)", [order,admin,finalKey]);
await status('delivered');
await as('authenticated',owner);
await count('public.book_versions',2);
await count('storage.objects',3);

await db.close();
console.log('Passed: private buckets, owner/other/admin RLS, file reservation, payment validation and deduplication, and draft/final publication.');
