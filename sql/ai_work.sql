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
