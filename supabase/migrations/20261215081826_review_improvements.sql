begin;
do $$ begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then raise exception 'Realtime Broadcast is unavailable: verify the Supabase Realtime installation before applying this migration'; end if;
end $$;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

alter table public.app_projects add column if not exists status text not null default 'active' check (status in ('active','settling','archived'));
alter table public.app_projects add column if not exists starts_on date;
alter table public.app_projects add column if not exists ends_on date;
alter table public.app_projects add constraint project_period_order check (ends_on is null or starts_on is null or ends_on >= starts_on);
alter table public.app_projects add column if not exists live_token uuid not null default gen_random_uuid();
alter table public.app_projects add column if not exists last_actor_id uuid references auth.users(id) on delete set null;

create table if not exists private.project_preferences (
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.app_projects(id) on delete cascade,
  pinned boolean not null default false,
  primary key(user_id,project_id)
);
alter table private.project_preferences enable row level security;

-- Column privileges supplement RLS: a viewer must not discover a write
-- capability, and an editor must not mutate the cascading ownership FK.
revoke select, update on public.app_projects from public, anon, authenticated;
revoke select(edit_token), update(owner_id,id,created_at,updated_at,live_token,expires_at,last_actor_id) on public.app_projects from public, anon, authenticated;
grant select(id,owner_id,name,payload,share_token,expires_at,primary_currency,secondary_currency,manual_rate,created_at,updated_at,status,live_token,last_actor_id,starts_on,ends_on) on public.app_projects to authenticated;
grant update(name,payload,primary_currency,secondary_currency,manual_rate,share_token,edit_token,status,starts_on,ends_on) on public.app_projects to authenticated;

create or replace function public.get_project_links(p_project_id uuid)
returns table(edit_token uuid,share_token uuid) language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null or not public.has_project_role(p_project_id,auth.uid(),'editor') then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;
  return query select p.edit_token,p.share_token from public.app_projects p where p.id=p_project_id;
end; $$;
revoke all on function public.get_project_links(uuid) from public,anon;
grant execute on function public.get_project_links(uuid) to authenticated;

-- Validate both account updates and direct edit-link RPC writes. Preserve
-- unrelated JSON fields for compatible old clients. Never rewrite old rows
-- in bulk: validation occurs only when their payload/currencies are edited.
create or replace function private.validate_project()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare
  person jsonb; expense jsonb; participant jsonb; weight jsonb;
  ids text[] := '{}'; expense_ids text[] := '{}'; participants text[];
  normalized jsonb := '[]'; code text; rate double precision; body jsonb;
begin
  if tg_op='UPDATE' then
    if new.payload is not distinct from old.payload and new.primary_currency is not distinct from old.primary_currency
      and new.secondary_currency is not distinct from old.secondary_currency and new.manual_rate is not distinct from old.manual_rate then
      return new;
    end if;
  end if;
  body := coalesce(new.payload,'{}'::jsonb);
  if jsonb_typeof(body) <> 'object' then raise exception 'Некорректный расчёт'; end if;
  body := jsonb_build_object('people','[]'::jsonb,'expenses','[]'::jsonb) || body;
  if jsonb_typeof(body->'people') <> 'array' or jsonb_typeof(body->'expenses') <> 'array' then raise exception 'Некорректные списки участников или трат'; end if;
  if jsonb_array_length(body->'people') > 500 or jsonb_array_length(body->'expenses') > 10000 then raise exception 'Слишком большой расчёт'; end if;
  if body ? 'projectName' and (jsonb_typeof(body->'projectName') <> 'string' or length(body->>'projectName') > 120) then raise exception 'Некорректное название'; end if;
  for person in select value from jsonb_array_elements(body->'people') loop
    if jsonb_typeof(person) <> 'object' or coalesce(jsonb_typeof(person->'id'),'') <> 'string'
      or coalesce(jsonb_typeof(person->'name'),'') <> 'string' or length(trim(person->>'name')) not between 1 and 120
      or length(person->>'id') not between 1 and 128 or (person->>'id')=any(ids) then raise exception 'Некорректный участник'; end if;
    ids := array_append(ids,person->>'id');
  end loop;
  for expense in select value from jsonb_array_elements(body->'expenses') loop
    if jsonb_typeof(expense) <> 'object' or coalesce(jsonb_typeof(expense->'id'),'') <> 'string'
      or length(expense->>'id') not between 1 and 128 or (expense->>'id')=any(expense_ids)
      or coalesce(jsonb_typeof(expense->'name'),'') <> 'string' or length(trim(expense->>'name')) not between 1 and 200
      or coalesce(jsonb_typeof(expense->'amount'),'') <> 'number' then raise exception 'Некорректная трата'; end if;
    if (expense->>'amount')::numeric <= 0 or (expense->>'amount')::numeric > 1000000000000 then raise exception 'Некорректная сумма'; end if;
    if not coalesce((expense->>'payerId')=any(ids),false) then raise exception 'Плательщик отсутствует в расчёте'; end if;
    if coalesce(jsonb_typeof(expense->'participantIds'),'') <> 'array' then raise exception 'Не выбраны участники траты'; end if;
    participants := '{}';
    for participant in select value from jsonb_array_elements(expense->'participantIds') loop
      if jsonb_typeof(participant) <> 'string' or not (participant#>>'{}')=any(ids)
        or (participant#>>'{}')=any(participants) then raise exception 'Некорректный состав траты'; end if;
      participants := array_append(participants,participant#>>'{}');
    end loop;
    if cardinality(participants)=0 then raise exception 'Не выбраны участники траты'; end if;
    if expense ? 'shares' and expense->'shares' <> 'null'::jsonb then
      if jsonb_typeof(expense->'shares') <> 'object' then raise exception 'Некорректные доли'; end if;
      for weight in select value from jsonb_each(expense->'shares') loop
        if jsonb_typeof(weight)<>'number' or (weight#>>'{}')::numeric < 0 or (weight#>>'{}')::numeric>1000000 then raise exception 'Некорректные доли'; end if;
      end loop;
    end if;
    code := upper(coalesce(nullif(expense->>'currency',''),new.primary_currency));
    if code=new.primary_currency then rate:=1;
    elsif code=new.secondary_currency then
      rate:=coalesce(new.manual_rate,nullif(expense->>'exchange_rate_used','')::double precision);
      if rate is null or rate<=0 or rate='Infinity'::double precision or rate='NaN'::double precision then raise exception 'Задайте курс проекта в настройках'; end if;
    else raise exception 'Валюта траты не настроена для проекта'; end if;
    normalized := normalized || jsonb_build_array(expense || jsonb_build_object('currency',code,'exchange_rate_used',rate));
    expense_ids := array_append(expense_ids,expense->>'id');
  end loop;
  new.payload := jsonb_set(body,'{expenses}',normalized);
  return new;
end; $$;
revoke all on function private.validate_project() from public;
create trigger app_projects_normalize before insert or update on public.app_projects for each row execute function private.validate_project();

-- Content timestamps include the workflow state; metadata does not conflict
-- with an otherwise current calculator. Versions remain monotonic.
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  if tg_table_schema='public' and tg_table_name='app_projects' then
    if new.payload is not distinct from old.payload and new.name is not distinct from old.name
      and new.primary_currency is not distinct from old.primary_currency and new.secondary_currency is not distinct from old.secondary_currency
      and new.manual_rate is not distinct from old.manual_rate and new.status is not distinct from old.status
      and new.starts_on is not distinct from old.starts_on and new.ends_on is not distinct from old.ends_on then
      new.updated_at:=old.updated_at; return new;
    end if;
    new.last_actor_id:=auth.uid();
  end if;
  new.updated_at:=greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');
  return new;
end; $$;

-- A read-only opaque notification topic is separate from the edit capability.
-- Messages contain no row data or identifiers. All data is read again through
-- the authorized snapshot API. Old topics stop receiving after access changes.
create or replace function private.rotate_project_channel()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.edit_token is distinct from old.edit_token or new.owner_id is distinct from old.owner_id then new.live_token:=gen_random_uuid(); end if;
  return new;
end; $$;
create trigger app_projects_rotate_channel before update on public.app_projects for each row execute function private.rotate_project_channel();

create or replace function private.notify_project()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' then
    perform realtime.send('{}'::jsonb,'changed','project:'||old.live_token::text,false);
    return old;
  end if;
  if tg_op='UPDATE' and (new.updated_at is distinct from old.updated_at or new.live_token is distinct from old.live_token or new.share_token is distinct from old.share_token) then
    perform realtime.send('{}'::jsonb,'changed','project:'||old.live_token::text,false);
    if new.live_token is distinct from old.live_token then perform realtime.send('{}'::jsonb,'changed','project:'||new.live_token::text,false); end if;
  end if;
  return new;
end; $$;
create trigger app_projects_notify after update or delete on public.app_projects for each row execute function private.notify_project();

create or replace function private.members_changed()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.app_projects set live_token=gen_random_uuid() where id=coalesce(new.project_id,old.project_id);
  return coalesce(new,old);
end; $$;
create trigger project_members_notify after insert or update or delete on public.project_members for each row execute function private.members_changed();
revoke all on function private.rotate_project_channel(),private.notify_project(),private.members_changed() from public;

create or replace function public.get_project_snapshot(p_project_id uuid default null,p_token uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  p public.app_projects; r text; own public.profiles; body jsonb; member_people jsonb; members jsonb;
begin
  if p_token is not null then
    select * into p from public.app_projects where edit_token=p_token and (expires_at is null or expires_at>now());
  elsif auth.uid() is not null then
    select projects.* into p from public.app_projects projects join public.project_members m on m.project_id=projects.id where projects.id=p_project_id and m.user_id=auth.uid();
  end if;
  if p.id is null then return null; end if;
  select role into r from public.project_members where project_id=p.id and user_id=auth.uid();
  select * into own from public.profiles where id=auth.uid();
  body:=coalesce(p.payload,'{}');
  if jsonb_typeof(body->'people') <> 'array' or body->'people' is null then body:=jsonb_set(body,'{people}','[]'); end if;
  if jsonb_typeof(body->'expenses') <> 'array' or body->'expenses' is null then body:=jsonb_set(body,'{expenses}','[]'); end if;
  -- Membership is reflected in a snapshot, without a write during a GET.
  select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',coalesce(nullif(trim(pr.display_name),''),split_part(pr.email,'@',1),'Участник')) order by m.created_at),'[]') into member_people
    from public.project_members m left join public.profiles pr on pr.id=m.user_id
    where m.project_id=p.id and not exists(select 1 from jsonb_array_elements(body->'people') person where person->>'id'=m.user_id::text);
  body:=jsonb_set(body,'{people}',(body->'people')||member_people);
  if r is not null then
    select coalesce(jsonb_agg(jsonb_build_object('user_id',m.user_id,'role',m.role,'email',pr.email,'display_name',pr.display_name,'joined_at',m.created_at) order by m.created_at),'[]') into members
      from public.project_members m left join public.profiles pr on pr.id=m.user_id where m.project_id=p.id;
  end if;
  return jsonb_build_object('id',p.id,'name',p.name,'payload',body,'primary_currency',p.primary_currency,'secondary_currency',p.secondary_currency,'manual_rate',p.manual_rate,
    'starts_on',p.starts_on,'ends_on',p.ends_on,'updated_at',p.updated_at,'live_token',p.live_token,'expires_at',p.expires_at,'is_claimed',p.owner_id is not null,'status',p.status,'share_token',p.share_token,
    'can_edit',p_token is not null or coalesce(r in ('owner','editor'),false),'role',r,'members',coalesce(members,'[]'),
    'profile',jsonb_build_object('display_name',own.display_name,'avatar_url',own.avatar_url,'email',own.email,'id',auth.uid()));
end; $$;
revoke all on function public.get_project_snapshot(uuid,uuid) from public;
grant execute on function public.get_project_snapshot(uuid,uuid) to anon,authenticated;

create or replace function public.get_project_index()
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(jsonb_agg(item order by item->>'updated_at' desc),'[]') from (
    select jsonb_build_object('id',p.id,'name',p.name,'updated_at',p.updated_at,'status',p.status,'primary_currency',p.primary_currency,'secondary_currency',p.secondary_currency,
      'starts_on',p.starts_on,'ends_on',p.ends_on,'live_token',p.live_token,'role',m.role,'member_count',(select count(*) from project_members pm where pm.project_id=p.id),
      'pinned',coalesce(pref.pinned,false),'last_actor',coalesce(pr.display_name,'Участник'),
      'expense_count',case when jsonb_typeof(p.payload->'expenses')='array' then jsonb_array_length(p.payload->'expenses') else 0 end) as item
    from public.app_projects p join public.project_members m on m.project_id=p.id and m.user_id=auth.uid()
    left join private.project_preferences pref on pref.project_id=p.id and pref.user_id=auth.uid()
    left join public.profiles pr on pr.id=p.last_actor_id
  ) q;
$$;
revoke all on function public.get_project_index() from public,anon;
grant execute on function public.get_project_index() to authenticated;

create or replace function public.set_project_pin(p_project_id uuid,p_pinned boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if auth.uid() is null or not public.is_project_member(p_project_id,auth.uid()) then raise exception 'Недостаточно прав' using errcode='42501'; end if;
  if p_pinned then update private.project_preferences set pinned=false where user_id=auth.uid(); end if;
  insert into private.project_preferences(user_id,project_id,pinned) values(auth.uid(),p_project_id,p_pinned)
    on conflict(user_id,project_id) do update set pinned=excluded.pinned;
end; $$;
revoke all on function public.set_project_pin(uuid,boolean) from public,anon;
grant execute on function public.set_project_pin(uuid,boolean) to authenticated;

-- Owners may manage editors/viewers, but ownership roles are RPC-only.
revoke update,insert on public.project_members from authenticated;
grant update(role) on public.project_members to authenticated;
drop policy if exists "Owners can change member roles" on public.project_members;
create policy "Owners can change member roles" on public.project_members for update to authenticated
  using (public.has_project_role(project_id,auth.uid(),'owner') and role<>'owner')
  with check (public.has_project_role(project_id,auth.uid(),'owner') and role<>'owner');
grant insert(project_id,user_id,role) on public.project_members to authenticated;
drop policy if exists "Owners can add members" on public.project_members;
create policy "Owners can add members" on public.project_members for insert to authenticated
  with check(public.has_project_role(project_id,auth.uid(),'owner') and role in ('editor','viewer'));
create or replace function public.create_project_copy(p_name text,p_payload jsonb,p_primary text,p_secondary text default null,p_rate double precision default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid; v_token uuid; v_name text;
begin
  v_name:=left(coalesce(nullif(trim(p_name),''),'Расчёт')||' — копия',120);
  if auth.uid() is null then v_token:=gen_random_uuid(); end if;
  insert into public.app_projects(owner_id,name,payload,primary_currency,secondary_currency,manual_rate,edit_token,expires_at)
    values(auth.uid(),v_name,jsonb_set(p_payload,'{projectName}',to_jsonb(v_name)),p_primary,p_secondary,p_rate,v_token,
      case when auth.uid() is null then now()+interval '30 days' else null end) returning id into v_id;
  return jsonb_build_object('id',v_id,'token',v_token);
end; $$;
revoke all on function public.create_project_copy(text,jsonb,text,text,double precision) from public;
grant execute on function public.create_project_copy(text,jsonb,text,text,double precision) to anon,authenticated;
commit;
