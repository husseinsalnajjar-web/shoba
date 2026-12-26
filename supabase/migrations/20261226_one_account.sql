-- حساب واحد لكل طالب: الطالب يختار أي حساب يبقى (المالك مستثنى)، والمحذوف ما يرجع وحده

-- الحسابات الثانية لنفس الطالب. sure = نفس اليوزر أو مربوطين (ينحذف مباشرة)، غيرها يحتاج موافقة المالك
create or replace function public.acct_dups(p_uid bigint)
returns table(tg_id bigint, full_name text, username text, grp text, updated_at timestamptz, sure boolean)
language sql stable security definer set search_path to 'public' as $$
  with me as (select s.*, name3(s.full_name) k3, name_key(s.full_name,4) k4, coalesce(array_length(string_to_array(rnorm(s.full_name),' '),1),0) w from students s
      where s.tg_id = p_uid and length(name3(s.full_name)) > 5
        and not exists (select 1 from admins a left join students o on o.tg_id = a.tg_id where a.role = 'owner' and (a.tg_id = s.tg_id or name3(o.full_name) = name3(s.full_name)))),
  c as (select o.*, name_key(o.full_name,4) k4, coalesce(array_length(string_to_array(rnorm(o.full_name),' '),1),0) w,
      (o.username is not null and lower(o.username) = lower(me.username))
        or exists (select 1 from tg_links l where (l.web_id = o.tg_id and l.tg_id = p_uid) or (l.web_id = p_uid and l.tg_id = o.tg_id)) sr,
      me.grp mg, me.k3 mk3, me.k4 mk4, me.w mw
    from me join students o on o.tg_id <> p_uid and name3(o.full_name) = me.k3)
  select c.tg_id, c.full_name, c.username, c.grp, c.updated_at, coalesce(c.sr, false) from c
  -- الاسم الثلاثي مرة وحدة بقوائم الكلية = نفس الشخص، حتى لو الاسم الرابع مكتوب بشكلين
  where c.sr or (select count(*) from roster r where name_key(r.norm,3) = c.mk3) = 1 or (c.grp = c.mg and (c.mw < 4 or c.w < 4 or c.k4 = c.mk4))
$$;

-- نقل أشياء الطالب للحساب الباقي. اللي موجود مثله بالحساب الباقي ما يتبدّل
create or replace function public.dup_move(victim bigint, kept bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
declare t text; c text; r record;
begin
  foreach t in array array['poll_votes','batch_bookings','ann_saved','ann_reactions','ann_prefs','notes','my_events','ev_progress','ev_prefs','study_asks','user_stickers','comments','comment_likes','chat_saved','push_subs','google_links'] loop
    c := case when t = 'google_links' then 'uid' else 'tg_id' end;
    for r in execute format('select ctid from public.%I where %I = $1', t, c) using victim loop
      begin execute format('update public.%I set %I = $1 where ctid = $2', t, c) using kept, r.ctid;
      exception when unique_violation then null; end;
    end loop;
  end loop;
end $$;

create or replace function public.dup_acct_delete(victim bigint, by_id bigint, kept bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s record; k record; sr boolean;
begin
  if victim = kept or exists (select 1 from public.admins a where a.role = 'owner' and a.tg_id = victim) then return; end if;
  select * into s from public.students where tg_id = victim; if not found then return; end if;
  select * into k from public.students where tg_id = kept; if not found then return; end if;
  sr := coalesce(lower(s.username) = lower(k.username), false) or exists (select 1 from public.tg_links l where (l.web_id = victim and l.tg_id = kept) or (l.web_id = kept and l.tg_id = victim));
  insert into public.dup_deleted(tg_id, full_name, username, grp, by_id, kept_id, snapshot)
    values (victim, s.full_name, s.username, s.grp, dup_acct_delete.by_id, kept, to_jsonb(s))
    on conflict (tg_id) do update set at = now(), snapshot = excluded.snapshot, by_id = excluded.by_id, kept_id = excluded.kept_id, full_name = excluded.full_name, username = excluded.username, grp = excluded.grp;
  -- يوزر حساب الموقع مكتوب باليد: ما ننقل له أشياء حساب التلي إلا إذا صاحب التلي هو اللي طلب
  if sr and (kept > 0 or dup_acct_delete.by_id = victim) then perform public.dup_move(victim, kept); end if;
  delete from public.students where tg_id = victim;
  delete from public.app_users where tg_id = victim;
  delete from public.push_subs where tg_id = victim;
  delete from public.login_codes where tg_id = victim;
  delete from public.recovery_codes where tg_id = victim;
  delete from public.tg_links where web_id = victim or tg_id = victim;
  -- المتصفح القديم يطلع من الحساب المحذوف
  insert into public.token_revoke(uid, before) values (victim, now()) on conflict (uid) do update set before = excluded.before;
  -- بقى بحساب الموقع: رسائل البوت تبقى توصله على التلي
  if sr and kept < 0 and victim > 0 then insert into public.tg_links(web_id, tg_id, username, linked_at) values (kept, victim, s.username, now()) on conflict do nothing; end if;
end $$;

-- الطالب اختار حساب الموقع: شنو هو؟ (يطلعله بالتلي بدل ما ينفتح حساب ثاني)
create or replace function public.dup_kept(p_uid bigint) returns table(tg_id bigint, full_name text, username text, first_name text, grp text)
language sql stable security definer set search_path to 'public' as $$
  select k.tg_id, k.full_name, k.username, k.first_name, k.grp from dup_deleted d join students k on k.tg_id = d.kept_id
  where d.tg_id = p_uid and p_uid > 0 and d.kept_id < 0 and not exists (select 1 from students s where s.tg_id = p_uid)
$$;

-- رجع لرأيه: يبقى بحساب التلي وينحذف حساب الموقع
create or replace function public.dup_back(p_uid bigint, p_user text) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare d record;
begin
  select x.* into d from public.dup_deleted x join public.dup_kept(p_uid) k on true where x.tg_id = p_uid for update of x; if not found then return false; end if;
  delete from public.dup_deleted where tg_id = p_uid;
  insert into public.students select * from jsonb_populate_record(null::public.students, d.snapshot || jsonb_build_object('username', coalesce(p_user, d.username), 'updated_at', now())) on conflict do nothing;
  perform public.dup_acct_delete(d.kept_id, p_uid, p_uid);
  return true;
end $$;

-- التطبيق يعيد تسجيل الحساب من الاسم المحفوظ بالجهاز: المحذوف ما يرجع إذا الحساب اللي اختاره بعده موجود
create or replace function public.dup_no_return() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from dup_deleted d where d.tg_id = new.tg_id and (new.tg_id < 0 or (d.kept_id < 0 and exists (select 1 from students k where k.tg_id = d.kept_id))))
    and not exists (select 1 from students s where s.tg_id = new.tg_id) then return null; end if;
  return new;
end $$;
drop trigger if exists dup_no_return_t on public.students;
create trigger dup_no_return_t before insert on public.students for each row execute function public.dup_no_return();

revoke all on function public.acct_dups(bigint), public.dup_move(bigint,bigint), public.dup_acct_delete(bigint,bigint,bigint), public.dup_kept(bigint), public.dup_back(bigint,text), public.dup_no_return() from public, anon, authenticated;
grant execute on function public.acct_dups(bigint), public.dup_move(bigint,bigint), public.dup_acct_delete(bigint,bigint,bigint), public.dup_kept(bigint), public.dup_back(bigint,text) to service_role;
