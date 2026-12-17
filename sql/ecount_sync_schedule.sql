-- 선택 배포 파일. 실행해도 예약을 등록하거나 동기화를 켜지 않는다.
-- 먼저 별도 시험 환경에서 pg_net 및 Supabase Vault 사용 가능 여부를 확인한다.
begin;
create table if not exists public.ec_sync_schedule_config (
  id boolean primary key default true check(id),
  enabled boolean not null default false,
  include_weekends boolean default false
);
alter table public.ec_sync_schedule_config enable row level security;
revoke all on public.ec_sync_schedule_config from public,anon,authenticated;
insert into public.ec_sync_schedule_config(id) values(true) on conflict do nothing;

create or replace function public.ecount_sync_should_run(p_enabled boolean,p_include_weekends boolean,p_now timestamptz)
returns boolean language sql immutable set search_path='' as $f$
  select coalesce(p_enabled and p_include_weekends is not null and p_now is not null
    and (p_include_weekends or extract(isodow from p_now at time zone 'Asia/Seoul') between 1 and 5)
    and (p_now at time zone 'Asia/Seoul')::time >= time '07:00'
    and (p_now at time zone 'Asia/Seoul')::time < time '20:00'
    and mod(extract(minute from p_now at time zone 'Asia/Seoul')::int,15)=0,false)
$f$;

create or replace function public.ecount_sync_tick() returns jsonb
language plpgsql security definer set search_path='' as $f$
declare cfg public.ec_sync_schedule_config%rowtype; endpoint text; token text; n integer; request_id bigint;
begin
  select * into cfg from public.ec_sync_schedule_config where id=true;
  if not found or not public.ecount_sync_should_run(cfg.enabled,cfg.include_weekends,clock_timestamp()) then
    return jsonb_build_object('status','skipped');
  end if;
  select count(*),max(decrypted_secret) into n,endpoint from vault.decrypted_secrets where name='ecount_sync_url';
  if n<>1 or endpoint is null or endpoint !~ '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/ecount-sync$' then
    return jsonb_build_object('status','failed','error_code','endpoint_invalid');
  end if;
  select count(*),max(decrypted_secret) into n,token from vault.decrypted_secrets where name='ecount_sync_token';
  if n<>1 or token is null or length(token)<32 or length(token)>2000 or token ~ '[[:space:]]' then
    return jsonb_build_object('status','failed','error_code','token_invalid');
  end if;
  request_id:=net.http_post(url:=endpoint,body:='{}'::jsonb,
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),timeout_milliseconds:=90000);
  return jsonb_build_object('status','queued','request_id',request_id);
exception when others then
  -- pg_net/Vault 오류 원문에는 주소·인증값이 포함될 수 있으므로 반환/기록하지 않는다.
  return jsonb_build_object('status','failed','error_code','schedule_request_failed');
end $f$;
revoke all on function public.ecount_sync_should_run(boolean,boolean,timestamptz) from public,anon,authenticated;
revoke all on function public.ecount_sync_tick() from public,anon,authenticated;
grant execute on function public.ecount_sync_should_run(boolean,boolean,timestamptz) to service_role;
grant execute on function public.ecount_sync_tick() to service_role;
commit;

-- 운영 승인·시험 완료 후에만 아래를 별도로 실행한다.
-- Vault에 ecount_sync_url, ecount_sync_token을 직접 저장한다(키 원문을 SQL 파일에 적지 않음).
-- 토큰은 Edge Function의 ECOUNT_SYNC_TOKEN과 일치해야 한다.
-- pg_cron은 매 15분 호출하며 함수가 한국 평일 07:00~19:45만 허용한다.
-- select cron.schedule('ecount-stock-sync','*/15 * * * *','select public.ecount_sync_tick();');
-- update public.ec_sync_schedule_config set enabled=true,include_weekends=false where id=true;
-- 중단: update public.ec_sync_schedule_config set enabled=false where id=true;
-- 실제 결과는 ec_sync_runs에서 확인한다. queued는 HTTP 성공/재고 반영 완료를 뜻하지 않는다.
