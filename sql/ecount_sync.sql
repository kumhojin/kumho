-- 이카운트 창고별 재고: 운영 적용은 별도 승인 후. 예약 실행은 이 파일에 없음.
-- 기존 stock_* 표는 다시 만들지 않는다. 현재 열은 읽기 전용으로 확인함.
begin;
create table if not exists public.ec_sync_runs (
  id uuid primary key default gen_random_uuid(),
  as_of date not null,
  mode text not null check (mode in ('validate','apply')),
  status text not null default 'running' check (status in ('running','validated','success','failed')),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  row_count integer,
  item_count integer,
  error_code text
);
alter table public.ec_sync_runs enable row level security;
revoke all on public.ec_sync_runs from public, anon, authenticated;
grant select on public.ec_sync_runs to authenticated;
drop policy if exists ec_sync_runs_owner on public.ec_sync_runs;
create policy ec_sync_runs_owner on public.ec_sync_runs for select to authenticated
using ((select public.is_ai_owner()));

create or replace function public.ecount_sync_begin(p_as_of date,p_mode text default 'validate') returns jsonb
language plpgsql security definer set search_path='' as $f$
declare rid uuid; stamp timestamptz:=clock_timestamp();
begin
  perform pg_catalog.pg_advisory_xact_lock(20261215,7);
  stamp:=clock_timestamp();
  if p_mode is null or p_mode not in ('validate','apply') or p_as_of is null or
     p_as_of<>(stamp at time zone 'Asia/Seoul')::date then
    raise exception 'sync_config_invalid';
  end if;
  -- 성공·실패 종료 후 10분 대기. 만료된 실행도 중단 시점부터 보수적으로 대기.
  update public.ec_sync_runs set status='failed',finished_at=stamp,error_code='run_expired'
    where status='running' and started_at<=stamp-interval '10 minutes';
  if exists(select 1 from public.ec_sync_runs where coalesce(finished_at,started_at)>stamp-interval '10 minutes') then
    return jsonb_build_object('status','skipped','error_code','cooldown');
  end if;
  insert into public.ec_sync_runs(as_of,mode,started_at) values(p_as_of,p_mode,stamp) returning id into rid;
  return jsonb_build_object('status','started','run_id',rid);
end $f$;

create or replace function public.ecount_sync_fail(p_run_id uuid,p_error_code text) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare safe_code text;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261215,7);
  safe_code:=case when p_error_code in ('upstream_failed','config_invalid','auth_failed','zone_failed','login_failed',
    'inventory_failed','response_invalid','warehouse_unmapped','request_timeout','snapshot_incomplete','quantity_invalid')
    then p_error_code else 'upstream_failed' end;
  update public.ec_sync_runs set status='failed',finished_at=clock_timestamp(),error_code=safe_code
    where id=p_run_id and status='running';
  return jsonb_build_object('ok',found);
end $f$;

-- 이전 시험 버전의 3개 인자 오버로드를 남기지 않는다.
drop function if exists public.ecount_stock_apply(jsonb,date,uuid);
create or replace function public.ecount_stock_apply(
  p_rows jsonb, p_as_of date, p_run_id uuid, p_mapped_warehouses text[] default null
) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare run public.ec_sync_runs%rowtype; n integer:=0; items integer:=0; old_n integer; old_items integer;
  failure text; stamp timestamptz:=clock_timestamp();
begin
  perform pg_catalog.pg_advisory_xact_lock(20261215,7);
  stamp:=clock_timestamp();
  select * into run from public.ec_sync_runs where id=p_run_id for update;
  if not found or run.status<>'running' then
    return jsonb_build_object('ok',false,'status','failed','error_code','run_not_active');
  end if;
  -- 아래 블록의 어느 단계에서 실패해도 두 재고 표의 변경은 함께 롤백한다.
  begin
    failure:='run_expired';
    if run.started_at<=stamp-interval '10 minutes' then raise exception 'rejected'; end if;
    failure:='date_invalid';
    if p_as_of is null or p_as_of<>run.as_of or p_as_of<>(stamp at time zone 'Asia/Seoul')::date then raise exception 'rejected'; end if;
    failure:='response_invalid';
    if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'rejected'; end if;
    n:=jsonb_array_length(p_rows);
    failure:='snapshot_empty';
    if n=0 then raise exception 'rejected'; end if;
    failure:='snapshot_incomplete';
    if n>=10000 then raise exception 'rejected'; end if;
    failure:='response_invalid';
    if exists(select 1 from jsonb_array_elements(p_rows) r where jsonb_typeof(r)<>'object'
      or jsonb_typeof(r->'item_code') is distinct from 'string' or nullif(btrim(r->>'item_code'),'') is null
      or jsonb_typeof(r->'wh') is distinct from 'string' or nullif(btrim(r->>'wh'),'') is null
      or length(r->>'item_code')>200 or length(r->>'wh')>200
      or (r ? 'item_name' and jsonb_typeof(r->'item_name') not in ('string','null'))
      or (r ? 'spec' and jsonb_typeof(r->'spec') not in ('string','null'))) then raise exception 'rejected'; end if;
    failure:='quantity_invalid';
    if exists(select 1 from jsonb_array_elements(p_rows) r where jsonb_typeof(r->'qty') is distinct from 'number'
      or abs((r->>'qty')::numeric)>1000000000000000) then raise exception 'rejected'; end if;
    failure:='duplicate_item_warehouse';
    if exists(select 1 from jsonb_array_elements(p_rows) r group by btrim(r->>'item_code'),btrim(r->>'wh') having count(*)>1) then raise exception 'rejected'; end if;
    select count(distinct btrim(r->>'item_code')) into items from jsonb_array_elements(p_rows) r;
    -- table locks protect against manual imports/edits as well as this RPC.
    lock table public.stock_wh,public.stock_now in share row exclusive mode;
    failure:='stale_snapshot';
    if exists(select 1 from public.stock_wh where as_of>p_as_of) or exists(select 1 from public.stock_now where as_of>p_as_of) then raise exception 'rejected'; end if;
    failure:='newer_local_data';
    if exists(select 1 from public.stock_wh where updated_at>run.started_at) or exists(select 1 from public.stock_now where updated_at>run.started_at) then raise exception 'rejected'; end if;
    select count(*) into old_n from public.stock_wh;
    select count(*) into old_items from public.stock_now;
    failure:='snapshot_shrank';
    if n::bigint*2<old_n or items::bigint*2<old_items then raise exception 'rejected'; end if;
    failure:='warehouse_missing';
    -- 전체 조회 시 0재고 창고는 응답에 없을 수 있다. 서버가 확인한 매핑에서
    -- 빠진 기존 창고는 삭제하지 않는다. 매핑 없는 직접 호출은 이전처럼 보수적으로 처리한다.
    if p_mapped_warehouses is null then
      if exists(select 1 from public.stock_wh old where not exists(
          select 1 from jsonb_array_elements(p_rows) r where btrim(r->>'wh')=old.wh))
        then raise exception 'rejected'; end if;
    elsif exists(select 1 from public.stock_wh where (wh = any(p_mapped_warehouses)) is not true)
       or exists(select 1 from jsonb_array_elements(p_rows) r
                 where (btrim(r->>'wh') = any(p_mapped_warehouses)) is not true) then
      raise exception 'rejected';
    end if;
    failure:='database_rejected';
    if run.mode='apply' then
      delete from public.stock_wh;
      delete from public.stock_now;
      insert into public.stock_wh(item_code,wh,qty,item_name,spec,as_of,updated_at)
        select btrim(r->>'item_code'),btrim(r->>'wh'),(r->>'qty')::numeric,coalesce(r->>'item_name',''),coalesce(r->>'spec',''),p_as_of,stamp
        from jsonb_array_elements(p_rows) r;
      insert into public.stock_now(item_code,qty,item_name,spec,as_of,file_name,updated_by,updated_at)
        select btrim(r->>'item_code'),sum((r->>'qty')::numeric),max(coalesce(r->>'item_name','')),max(coalesce(r->>'spec','')),
          p_as_of,'이카운트 API','ecount-sync',stamp
        from jsonb_array_elements(p_rows) r group by btrim(r->>'item_code');
      -- 기존 qty 열이 정수 등 좁은 형식인 경우 조용한 반올림을 허용하지 않는다.
      failure:='quantity_precision_lost';
      if exists(select 1 from jsonb_array_elements(p_rows) r join public.stock_wh w
        on w.item_code=btrim(r->>'item_code') and w.wh=btrim(r->>'wh')
        where w.qty::numeric<>(r->>'qty')::numeric) or exists(
        select 1 from (select btrim(r->>'item_code') as code,sum((r->>'qty')::numeric) as qty
          from jsonb_array_elements(p_rows) r group by btrim(r->>'item_code')) e
        join public.stock_now w on w.item_code=e.code where w.qty::numeric<>e.qty) then raise exception 'rejected'; end if;
    end if;
    failure:=null;
  exception when others then
    -- Never persist SQLERRM: it can contain upstream input, credentials or inventory values.
    null;
  end;
  if failure is not null then
    update public.ec_sync_runs set status='failed',finished_at=clock_timestamp(),row_count=n,item_count=items,error_code=failure where id=p_run_id;
    return jsonb_build_object('ok',false,'status','failed','rows',n,'items',items,'error_code',failure);
  end if;
  update public.ec_sync_runs set status=case when run.mode='apply' then 'success' else 'validated' end,
    finished_at=clock_timestamp(),row_count=n,item_count=items where id=p_run_id;
  return jsonb_build_object('ok',true,'status',case when run.mode='apply' then 'success' else 'validated' end,'rows',n,'items',items);
end $f$;

-- 로그인 재사용: 키 원문 대신 환경/계정/인증키 SHA256으로 구분.
-- 세션 원문은 이 비공개 표에만 저장. 만료 시간은 회사 자동 로그아웃 설정에 따름. 확인된 인증 실패/키 변경 때만 제거.
create table if not exists public.ec_sync_sessions (
  identity_hash text primary key check (identity_hash ~ '^[0-9a-f]{64}$'),
  zone text not null check (zone ~ '^[A-Za-z0-9]{1,4}$'),
  session_token text not null check (length(session_token) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
alter table public.ec_sync_sessions enable row level security;
revoke all on public.ec_sync_sessions from public,anon,authenticated;

create or replace function public.ecount_session_get(p_identity text) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare result jsonb;
begin
  if p_identity is null or p_identity !~ '^[0-9a-f]{64}$' then raise exception 'sync_config_invalid'; end if;
  select jsonb_build_object('zone',zone,'session',session_token) into result
    from public.ec_sync_sessions where identity_hash=p_identity
    and created_at<=clock_timestamp();
  return result;
end $f$;
create or replace function public.ecount_session_put(p_identity text,p_zone text,p_session text) returns jsonb
language plpgsql security definer set search_path='' as $f$
begin
  if p_identity is null or p_identity !~ '^[0-9a-f]{64}$' or p_zone is null or p_zone !~ '^[A-Za-z0-9]{1,4}$'
    or p_session is null or nullif(btrim(p_session),'') is null or length(p_session)>2000 then
    raise exception 'sync_config_invalid';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261215,8);
  delete from public.ec_sync_sessions where identity_hash<>p_identity;
  insert into public.ec_sync_sessions(identity_hash,zone,session_token,created_at)
    values(p_identity,p_zone,p_session,clock_timestamp())
    on conflict(identity_hash) do update set zone=excluded.zone,session_token=excluded.session_token,created_at=excluded.created_at;
  return jsonb_build_object('ok',true);
end $f$;
create or replace function public.ecount_session_clear(p_identity text) returns jsonb
language plpgsql security definer set search_path='' as $f$
begin
  if p_identity is null or p_identity !~ '^[0-9a-f]{64}$' then raise exception 'sync_config_invalid'; end if;
  perform pg_catalog.pg_advisory_xact_lock(20261215,8);
  delete from public.ec_sync_sessions where identity_hash=p_identity;
  return jsonb_build_object('ok',true);
end $f$;
revoke all on function public.ecount_session_get(text) from public,anon,authenticated;
revoke all on function public.ecount_session_put(text,text,text) from public,anon,authenticated;
revoke all on function public.ecount_session_clear(text) from public,anon,authenticated;
grant execute on function public.ecount_session_get(text) to service_role;
grant execute on function public.ecount_session_put(text,text,text) to service_role;
grant execute on function public.ecount_session_clear(text) to service_role;

revoke all on function public.ecount_sync_begin(date,text) from public,anon,authenticated;
revoke all on function public.ecount_sync_fail(uuid,text) from public,anon,authenticated;
revoke all on function public.ecount_stock_apply(jsonb,date,uuid,text[]) from public,anon,authenticated;
grant execute on function public.ecount_sync_begin(date,text) to service_role;
grant execute on function public.ecount_sync_fail(uuid,text) to service_role;
grant execute on function public.ecount_stock_apply(jsonb,date,uuid,text[]) to service_role;
commit;
