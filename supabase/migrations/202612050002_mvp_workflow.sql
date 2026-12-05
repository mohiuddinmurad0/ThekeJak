-- Privileged workflow writes are callable only with the Worker's Supabase secret.
begin;

alter table public.orders add column utm_campaign text check (char_length(utm_campaign) <= 120);

create function public.create_storybook_order(
  p_user_id uuid, p_id uuid, p_template text, p_recipient text, p_gift_from text,
  p_title text, p_body text, p_campaign text
) returns uuid language plpgsql set search_path = '' as $$
begin
  if coalesce(char_length(btrim(p_body)), 0) = 0 then
    raise exception 'A first story is required';
  end if;
  insert into public.orders (id, user_id, template, recipient_name, gift_from, utm_campaign)
    values (p_id, p_user_id, p_template, p_recipient, p_gift_from, p_campaign)
    on conflict (id) do nothing;
  if not exists (select 1 from public.orders where id = p_id and user_id = p_user_id) then
    raise exception 'Order not found' using errcode = '42501';
  end if;
  insert into public.stories (order_id, position, title, body)
    values (p_id, 1, p_title, p_body) on conflict (order_id, position) do nothing;
  return p_id;
end;
$$;

create function public.claim_storybook_payment(p_user_id uuid, p_order_id uuid, p_txid text)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.orders
    where id = p_order_id and user_id = p_user_id and status = 'pending_payment' for update;
  if not found then
    raise exception 'Order is not awaiting payment';
  end if;
  insert into public.payments (order_id, transaction_id) values (p_order_id, upper(btrim(p_txid)))
    on conflict (order_id) do update set
      transaction_id = excluded.transaction_id, submitted_at = now()
    where payments.verified_at is null;
end;
$$;

create function public.save_storybook_story(
  p_user_id uuid, p_order_id uuid, p_position smallint, p_title text, p_body text, p_contributor text
) returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.orders
    where id = p_order_id and user_id = p_user_id and status = 'collecting' for update;
  if not found then raise exception 'This order is not collecting stories'; end if;
  insert into public.stories (order_id, position, title, body, contributor_name)
    values (p_order_id, p_position, p_title, p_body, p_contributor)
    on conflict (order_id, position) do update set
      title = excluded.title, body = excluded.body, contributor_name = excluded.contributor_name;
end;
$$;

create function public.reserve_storybook_asset(
  p_user_id uuid, p_order_id uuid, p_position smallint, p_kind text, p_slot smallint
) returns public.assets language plpgsql set search_path = '' as $$
declare v_asset public.assets%rowtype;
begin
  perform 1 from public.orders
    where id = p_order_id and user_id = p_user_id and status = 'collecting' for update;
  if not found then raise exception 'This order is not collecting stories'; end if;
  if (p_kind = 'photo' and p_slot not in (p_position * 2 - 1, p_position * 2))
    or (p_kind = 'audio' and p_slot <> p_position) then
    raise exception 'Invalid media slot';
  end if;
  insert into public.stories (order_id, position) values (p_order_id, p_position)
    on conflict (order_id, position) do nothing;
  insert into public.assets (order_id, story_position, kind, slot)
    values (p_order_id, p_position, p_kind, p_slot)
    on conflict (order_id, kind, slot) do nothing;
  select * into v_asset from public.assets
    where order_id = p_order_id and kind = p_kind and slot = p_slot;
  return v_asset;
end;
$$;

create function public.submit_storybook_order(p_user_id uuid, p_order_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.orders
    where id = p_order_id and user_id = p_user_id and status = 'collecting' for update;
  if not found then raise exception 'This order is not collecting stories'; end if;
  if (select count(*) from public.stories s where s.order_id = p_order_id and (
      nullif(btrim(s.body), '') is not null or exists (
        select 1 from public.assets a join storage.objects f
          on f.bucket_id = a.bucket_id and f.name = a.object_key
        where a.order_id = s.order_id and a.story_position = s.position and a.kind = 'audio'
      )
    )) <> 5 then
    raise exception 'Each of the five stories needs text or an uploaded audio file';
  end if;
  update public.orders set status = 'submitted' where id = p_order_id;
end;
$$;

create function public.review_storybook_draft(
  p_user_id uuid, p_order_id uuid, p_book_id uuid, p_decision text, p_note text
) returns void language plpgsql set search_path = '' as $$
declare v_previous_note text; v_latest_book uuid;
begin
  select revision_note into v_previous_note from public.orders
    where id = p_order_id and user_id = p_user_id and status = 'draft_ready' for update;
  if not found then raise exception 'No published draft awaits review'; end if;
  select id into v_latest_book from public.book_versions
    where order_id = p_order_id and kind = 'draft' order by version_no desc limit 1;
  if not found or v_latest_book is distinct from p_book_id then
    raise exception 'Review the latest draft';
  end if;
  if p_decision = 'approve' then
    update public.orders set status = 'approved' where id = p_order_id;
  elsif p_decision = 'revise' and v_previous_note is null and nullif(btrim(p_note), '') is not null then
    update public.orders set status = 'revision_requested', revision_note = btrim(p_note)
      where id = p_order_id;
  else
    raise exception 'This revision request is unavailable';
  end if;
end;
$$;

-- Lock the order while removing media, so submission and removal serialize.
create function private.storybook_can_remove_media(p_bucket text, p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.assets a join public.orders o on o.id = a.order_id
    where a.bucket_id = p_bucket and a.object_key = p_key
      and o.user_id = (select auth.uid()) and o.status = 'collecting'
    for update of o;
  return found;
end;
$$;
revoke all on function private.storybook_can_remove_media(text, text) from public, anon, authenticated;
grant execute on function private.storybook_can_remove_media(text, text) to authenticated;

-- An owner can remove a file through the Storage API and reuse its slot.
create policy storybook_media_remove on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('story-photos', 'story-audio')
    and private.storybook_can_remove_media(bucket_id, name)
  );

revoke all on function
  public.create_storybook_order(uuid, uuid, text, text, text, text, text, text),
  public.claim_storybook_payment(uuid, uuid, text),
  public.save_storybook_story(uuid, uuid, smallint, text, text, text),
  public.reserve_storybook_asset(uuid, uuid, smallint, text, smallint),
  public.submit_storybook_order(uuid, uuid),
  public.review_storybook_draft(uuid, uuid, uuid, text, text)
from public, anon, authenticated;
grant execute on function
  public.create_storybook_order(uuid, uuid, text, text, text, text, text, text),
  public.claim_storybook_payment(uuid, uuid, text),
  public.save_storybook_story(uuid, uuid, smallint, text, text, text),
  public.reserve_storybook_asset(uuid, uuid, smallint, text, smallint),
  public.submit_storybook_order(uuid, uuid),
  public.review_storybook_draft(uuid, uuid, uuid, text, text)
to service_role;

commit;
