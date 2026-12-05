-- ThekeJak MVP. Run once in the SQL Editor of a fresh Supabase project.
-- Browser: publishable key + signed-in user's JWT. Worker: secret key only.
-- Use the Storage API for file uploads and deletes.

begin;

create schema if not exists private;

create table private.storybook_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table private.storybook_admins enable row level security;
revoke all on private.storybook_admins from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;
grant select on private.storybook_admins to service_role;

create function private.is_storybook_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.storybook_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function private.is_storybook_admin() from public, anon, authenticated;
grant execute on function private.is_storybook_admin() to authenticated;

-- Safe for the Admin UI and the Worker to call with the user's JWT.
create function public.is_storybook_admin()
returns boolean
language sql stable security invoker
set search_path = ''
as $$
  select private.is_storybook_admin();
$$;

revoke all on function public.is_storybook_admin() from public, anon, authenticated;
grant execute on function public.is_storybook_admin() to authenticated;

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  template text not null check (template in ('family', 'anniversary', 'farewell')),
  recipient_name text not null check (char_length(btrim(recipient_name)) between 1 and 120),
  gift_from text check (char_length(gift_from) <= 120),
  amount_bdt integer not null default 1490 check (amount_bdt > 0),
  status text not null default 'pending_payment' check (status in (
    'pending_payment', 'collecting', 'submitted', 'draft_ready',
    'revision_requested', 'approved', 'delivered', 'cancelled'
  )),
  revision_note text check (char_length(btrim(revision_note)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index orders_user_created_idx on public.orders (user_id, created_at desc);
create index orders_status_created_idx on public.orders (status, created_at desc);

create table public.stories (
  order_id uuid not null references public.orders(id),
  position smallint not null check (position between 1 and 5),
  title text check (char_length(title) <= 160),
  body text check (char_length(body) <= 8000),
  contributor_name text check (char_length(contributor_name) <= 120),
  primary key (order_id, position)
);

-- The Worker reserves a slot before the customer uploads to the exact key.
-- A photo can belong to a story or be used on the cover. Audio belongs to a story.
create table public.assets (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  story_position smallint,
  kind text not null check (kind in ('photo', 'audio')),
  slot smallint not null,
  caption text check (char_length(caption) <= 300),
  bucket_id text generated always as (
    case when kind = 'photo' then 'story-photos' else 'story-audio' end
  ) stored,
  object_key text generated always as (order_id::text || '/' || id::text) stored,
  unique (order_id, kind, slot),
  unique (bucket_id, object_key),
  foreign key (order_id, story_position) references public.stories(order_id, position),
  check (
    (kind = 'photo' and slot between 1 and 10)
    or (kind = 'audio' and story_position is not null and slot = story_position)
  )
);

create table public.payments (
  order_id uuid primary key references public.orders(id),
  transaction_id text not null check (transaction_id ~ '^[A-Z0-9]{6,40}$'),
  submitted_at timestamptz not null default now(),
  verified_at timestamptz,
  verified_amount_bdt integer check (verified_amount_bdt > 0),
  verified_by uuid references auth.users(id),
  check (
    (verified_at is null and verified_amount_bdt is null and verified_by is null)
    or (verified_at is not null and verified_amount_bdt is not null and verified_by is not null)
  )
);

-- A mistyped claim cannot reserve somebody else's transaction ID.
create unique index payments_one_use_per_verified_transaction
  on public.payments (transaction_id) where verified_at is not null;

create table public.book_versions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  kind text not null check (kind in ('draft', 'final')),
  version_no smallint not null check (version_no > 0),
  object_key text not null unique,
  created_at timestamptz not null default now(),
  unique (order_id, kind, version_no),
  check (
    split_part(object_key, '/', 1) = order_id::text
    and split_part(object_key, '/', 2) = kind
    and split_part(object_key, '/', 3) ~ '^[A-Za-z0-9_-]+[.]pdf$'
    and cardinality(string_to_array(object_key, '/')) = 3
  )
);

create unique index book_versions_one_final_per_order
  on public.book_versions (order_id) where kind = 'final';

-- Customer and Admin sessions can read via RLS. Business writes go through the Worker.
revoke all on public.orders, public.stories, public.assets, public.payments,
  public.book_versions from public, anon, authenticated;
grant select on public.orders, public.stories, public.assets, public.payments,
  public.book_versions to authenticated;
grant select, insert, update, delete on public.orders, public.stories, public.assets,
  public.payments, public.book_versions to service_role;

alter table public.orders enable row level security;
alter table public.stories enable row level security;
alter table public.assets enable row level security;
alter table public.payments enable row level security;
alter table public.book_versions enable row level security;

create policy storybook_orders_read on public.orders
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_storybook_admin()));

-- These child policies rely on the visible parent orders. Orders does not read child tables.
create policy storybook_stories_read on public.stories
  for select to authenticated
  using (exists (select 1 from public.orders o where o.id = stories.order_id));

create policy storybook_assets_read on public.assets
  for select to authenticated
  using (exists (select 1 from public.orders o where o.id = assets.order_id));

create policy storybook_payments_read on public.payments
  for select to authenticated
  using (exists (select 1 from public.orders o where o.id = payments.order_id));

create policy storybook_books_read on public.book_versions
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o where o.id = book_versions.order_id
      and (book_versions.kind = 'draft' or o.status = 'delivered' or (select private.is_storybook_admin()))
    )
  );

-- Bucket creation is SQL-supported. File operations stay in the Storage API.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('story-photos', 'story-photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp']),
  ('story-audio', 'story-audio', false, 8388608,
    array['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav']),
  ('book-pdfs', 'book-pdfs', false, 15728640, array['application/pdf']);

create policy storybook_media_read on storage.objects
  for select to authenticated
  using (
    bucket_id in ('story-photos', 'story-audio')
    and exists (
      select 1 from public.assets a
      where a.bucket_id = objects.bucket_id and a.object_key = objects.name
    )
  );

create policy storybook_media_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('story-photos', 'story-audio')
    and exists (
      select 1 from public.assets a
      join public.orders o on o.id = a.order_id
      where a.bucket_id = objects.bucket_id and a.object_key = objects.name
        and o.user_id = (select auth.uid()) and o.status = 'collecting'
    )
  );

create policy storybook_pdf_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'book-pdfs' and (
      (select private.is_storybook_admin()) or exists (
        select 1 from public.book_versions b where b.object_key = objects.name
      )
    )
  );

create policy storybook_pdf_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'book-pdfs'
    and (select private.is_storybook_admin())
    and cardinality(string_to_array(name, '/')) = 3
    and split_part(name, '/', 3) ~ '^[A-Za-z0-9_-]+[.]pdf$'
    and exists (
      select 1 from public.orders o
      where o.id::text = split_part(objects.name, '/', 1)
        and (
          (split_part(objects.name, '/', 2) = 'draft' and o.status in ('submitted', 'revision_requested'))
          or (split_part(objects.name, '/', 2) = 'final' and o.status = 'approved')
        )
    )
  );

-- Worker-only. Read the real merchant transaction before invoking this function.
-- The Worker gets the Admin ID from the verified Supabase session.
create function public.verify_storybook_payment(
  p_order_id uuid, p_admin_id uuid, p_transaction_id text, p_amount_bdt integer
)
returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_expected_amount integer;
  v_payment public.payments%rowtype;
begin
  if not exists (select 1 from private.storybook_admins where user_id = p_admin_id) then
    raise exception 'Admin role required' using errcode = '42501';
  end if;

  select status, amount_bdt into v_status, v_expected_amount
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;

  select * into v_payment from public.payments where order_id = p_order_id for update;
  if not found
    or v_payment.transaction_id is distinct from upper(btrim(p_transaction_id))
    or p_amount_bdt is distinct from v_expected_amount then
    raise exception 'Transaction ID or amount does not match the order';
  end if;

  if v_payment.verified_at is not null then
    return;
  end if;

  if v_status <> 'pending_payment' then
    raise exception 'Order is not awaiting payment';
  end if;

  update public.payments
    set verified_at = now(), verified_amount_bdt = p_amount_bdt, verified_by = p_admin_id
    where order_id = p_order_id;
  update public.orders set status = 'collecting' where id = p_order_id;
end;
$$;

revoke all on function public.verify_storybook_payment(uuid, uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.verify_storybook_payment(uuid, uuid, text, integer) to service_role;

-- Worker-only. Use this after the Admin uploads the PDF through the Storage API.
create function public.publish_storybook_pdf(
  p_order_id uuid, p_admin_id uuid, p_kind text, p_object_key text
)
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_book_id uuid;
  v_version smallint;
  v_next_status text;
begin
  if not exists (select 1 from private.storybook_admins where user_id = p_admin_id) then
    raise exception 'Admin role required' using errcode = '42501';
  end if;

  select status into v_status from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;

  -- A retry for the same published file simply returns its existing version.
  select id into v_book_id from public.book_versions
    where order_id = p_order_id and kind = p_kind and object_key = p_object_key;
  if found then
    return v_book_id;
  end if;

  if p_kind = 'draft' and v_status in ('submitted', 'revision_requested') then
    v_next_status := 'draft_ready';
  elsif p_kind = 'final' and v_status = 'approved' then
    v_next_status := 'delivered';
  else
    raise exception 'The order is not ready for this PDF';
  end if;

  if not exists (
    select 1 from storage.objects where bucket_id = 'book-pdfs' and name = p_object_key
  ) then
    raise exception 'Upload the PDF to book-pdfs before publishing';
  end if;

  select coalesce(max(version_no), 0) + 1 into v_version
    from public.book_versions where order_id = p_order_id and kind = p_kind;
  insert into public.book_versions (order_id, kind, version_no, object_key)
    values (p_order_id, p_kind, v_version, p_object_key) returning id into v_book_id;
  update public.orders set status = v_next_status where id = p_order_id;

  return v_book_id;
end;
$$;

revoke all on function public.publish_storybook_pdf(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.publish_storybook_pdf(uuid, uuid, text, text) to service_role;

commit;

-- After signing in once, add yourself from the SQL Editor. Replace the example email.
-- insert into private.storybook_admins (user_id)
-- select id from auth.users
-- where lower(email) = lower('you@example.com') and email_confirmed_at is not null
-- on conflict (user_id) do nothing;
