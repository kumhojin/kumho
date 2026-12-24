begin;
-- 2026-12-15 AI 작업 공간: AI들(Claude · Codex · LM Studio 등)이 함께 쓰는 할 일 표 + 작업 기록
-- adminkumho 계정만 보고 쓸 수 있음 (그 계정으로 만든 API 키로만 AI도 접근)
create or replace function public.is_ai_owner() returns boolean
language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select username = 'adminkumho' from public.profiles where id = auth.uid()), false)
$f$;

create table if not exists public.ai_tasks (
  id bigint generated always as identity primary key,
  title text not null,
  detail text,
  status text not null default '할 일' check (status in ('할 일','진행 중','검토','완료','보류')),
  assignee text,
  created_by text not null default '현성',
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.ai_notes (
  id bigint generated always as identity primary key,
  task_id bigint references public.ai_tasks(id) on delete cascade,
  agent text not null default '현성',
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.ai_tasks enable row level security;
alter table public.ai_notes enable row level security;
revoke all on public.ai_tasks, public.ai_notes from anon, authenticated;
grant select, insert, update, delete on public.ai_tasks, public.ai_notes to authenticated;
drop policy if exists ai_tasks_owner on public.ai_tasks;
drop policy if exists ai_notes_owner on public.ai_notes;
create policy ai_tasks_owner on public.ai_tasks for all to authenticated using ((select is_ai_owner())) with check ((select is_ai_owner()));
create policy ai_notes_owner on public.ai_notes for all to authenticated using ((select is_ai_owner())) with check ((select is_ai_owner()));

-- ai-api 함수용: 키 → 계정 + 키 이름(어느 AI인지)
create or replace function public.api_key_lookup(p_hash text) returns table(user_id uuid, name text)
language sql security definer set search_path to 'public' as $f$
  update public.api_keys set last_used_at = now() where key_hash = p_hash and revoked_at is null returning user_id, name
$f$;
revoke execute on function public.api_key_lookup(text) from public, anon, authenticated;
grant execute on function public.api_key_lookup(text) to service_role;
revoke execute on function public.is_ai_owner() from public, anon;
grant execute on function public.is_ai_owner() to authenticated;

-- #3: MCP뿐 아니라 ai-api 일반 REST에도 같은 규칙 적용.
-- 배포 순서: ai-api의 내부 x-kumho-key-hash 전달을 먼저 배포한 뒤 이 SQL 적용.
-- 이 헤더는 키 해시이므로 비밀로 취급하며 로그/오류/응답에 노출하지 않는다.
-- 브라우저의 직접 Supabase 세션에는 헤더가 없고 현성으로 기록한다.
create or replace function public.ai_work_actor() returns text
language plpgsql security definer set search_path = '' as $f$
declare h text; actor text;
begin
  if not public.is_ai_owner() then raise exception 'AI 작업 공간 권한이 없습니다.'; end if;
  h := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-kumho-key-hash';
  if h is null then return '현성'; end if;
  select left(btrim(k.name),40) into actor from public.api_keys k
    where k.key_hash=h and k.user_id=auth.uid() and k.revoked_at is null;
  if actor is null or actor='' or actor='현성' then
    raise exception 'AI 키를 확인해 주세요. 현성은 사람 전용 이름입니다.';
  end if;
  return actor;
end $f$;
revoke all on function public.ai_work_actor() from public, anon, authenticated;

-- 행 잠금 전에 두 표의 쓰기를 직렬화하여 FK cascade와 기록 추가의 교착을 피한다.
create or replace function public.ai_work_lock() returns trigger
language plpgsql set search_path = '' as $f$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261215, 3);
  return null;
end $f$;
revoke all on function public.ai_work_lock() from public, anon, authenticated;
drop trigger if exists ai_tasks_lock on public.ai_tasks;
create trigger ai_tasks_lock before insert or update or delete on public.ai_tasks
for each statement execute function public.ai_work_lock();
drop trigger if exists ai_notes_lock on public.ai_notes;
create trigger ai_notes_lock before insert or update or delete on public.ai_notes
for each statement execute function public.ai_work_lock();

-- 비교할 때만 폭 없는 문자와 공백을 정리한다. 기록 본문(이모지 조합 등)은 보존.
create or replace function public.ai_work_note_norm(value text) returns text
language sql immutable set search_path = '' as $f$
  select lower(btrim(regexp_replace(regexp_replace(value,U&'[\200B-\200D\2060]','','g'),U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',' ','g')))
$f$;
revoke all on function public.ai_work_note_norm(text) from public, anon, authenticated;

create or replace function public.ai_work_guard() returns trigger
language plpgsql security definer set search_path = '' as $f$
declare actor text; n integer; agents integer; human boolean; duplicate boolean;
begin
  actor := public.ai_work_actor();
  if actor <> '현성' and current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'AI 작업 기록은 READ COMMITTED 트랜잭션에서만 쓸 수 있습니다.';
  end if;
  if TG_TABLE_NAME='ai_notes' then
    if TG_OP <> 'INSERT' and actor <> '현성' then
      raise exception 'AI 기록은 수정·삭제하지 않고 새 기록으로 정정해 주세요.';
    end if;
    if TG_OP='DELETE' then return OLD; end if;
    NEW.agent := actor;
    NEW.created_at := clock_timestamp();
    if actor <> '현성' then
      -- JavaScript /\s/와 같은 집합으로 NBSP/BOM 우회도 차단.
      NEW.body := regexp_replace(NEW.body,U&'^[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+|[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+$','','g');
      if NEW.body is null or public.ai_work_note_norm(NEW.body)='' or char_length(NEW.body)<5 or char_length(NEW.body)>4000 then
        raise exception 'AI 기록은 5~4000자로 적어 주세요.';
      end if;
      select count(*), count(distinct x.agent), coalesce(bool_or(x.agent='현성'),false),
        coalesce(bool_or(public.ai_work_note_norm(x.body) = public.ai_work_note_norm(NEW.body)),false)
        into n,agents,human,duplicate
        from (select a.agent,a.body from public.ai_notes a
          where a.task_id is not distinct from NEW.task_id order by a.id desc limit 6) x;
      if duplicate then raise exception '앞 기록과 같은 내용입니다. 새 정보만 적으세요.'; end if;
      if n>=6 and agents>=2 and not human then
        raise exception 'AI끼리 6번 주고받았습니다. 현성의 답을 기다려 주세요.';
      end if;
    end if;
  else
    if TG_OP='DELETE' then
      if actor <> '현성' then raise exception 'AI는 할 일을 삭제할 수 없습니다. 상태를 바꿔 주세요.'; end if;
      return OLD;
    end if;
    if TG_OP='UPDATE' then
      if actor <> '현성' then
        if NEW.id<>OLD.id then raise exception '할 일 번호는 바꿀 수 없습니다.'; end if;
        if OLD.status='진행 중' and nullif(OLD.assignee,'') is not null and OLD.assignee<>actor then
          raise exception '이미 다른 AI가 진행 중입니다. 한 할 일에는 한 AI만.';
        end if;
      end if;
      NEW.created_by := OLD.created_by;
      NEW.created_at := OLD.created_at;
    else
      NEW.created_by := actor;
      NEW.created_at := clock_timestamp();
    end if;
    NEW.updated_by := actor;
    NEW.updated_at := clock_timestamp();
    if actor <> '현성' and NEW.status='진행 중' then
      if nullif(btrim(NEW.assignee),'') is null then NEW.assignee:=actor; end if;
      if NEW.assignee<>actor then raise exception '진행 중인 할 일은 자기 이름으로 맡아 주세요.'; end if;
    end if;
  end if;
  return NEW;
end $f$;
revoke all on function public.ai_work_guard() from public, anon, authenticated;
drop trigger if exists ai_tasks_guard on public.ai_tasks;
create trigger ai_tasks_guard before insert or update or delete on public.ai_tasks
for each row execute function public.ai_work_guard();
drop trigger if exists ai_notes_guard on public.ai_notes;
create trigger ai_notes_guard before insert or update or delete on public.ai_notes
for each row execute function public.ai_work_guard();

commit;
