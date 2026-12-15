-- 2026-12-15 AI용 API 키: 키는 계정에 묶이고, 그 계정 권한 그대로 사용 (ai-api 함수가 키 → 계정 세션으로 바꿈)
-- 키 원문은 저장하지 않고 sha256 해시만 저장. 원문은 만들 때 한 번만 보여 줌.
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
alter table public.api_keys enable row level security;
revoke all on public.api_keys from anon, authenticated;
grant select (id, user_id, name, prefix, created_at, last_used_at, revoked_at) on public.api_keys to authenticated;
drop policy if exists api_keys_read on public.api_keys;
create policy api_keys_read on public.api_keys for select to authenticated
  using (user_id = auth.uid() or (select my_role()) = 'admin');

create or replace function public.api_key_create(p_name text) returns text
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare k text;
begin
  if auth.uid() is null or my_role() not in ('admin','user','worker') then raise exception '승인된 계정만 API 키를 만들 수 있습니다.'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception '키 이름을 적어 주세요.'; end if;
  if (select count(*) from public.api_keys where user_id = auth.uid() and revoked_at is null) >= 10 then raise exception 'API 키는 한 계정에 10개까지입니다.'; end if;
  k := 'kumho_' || encode(gen_random_bytes(24), 'hex');
  insert into public.api_keys(user_id, name, prefix, key_hash) values (auth.uid(), left(trim(p_name), 40), left(k, 12), encode(digest(k, 'sha256'), 'hex'));
  return k;
end $f$;

create or replace function public.api_key_revoke(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $f$
begin
  update public.api_keys set revoked_at = now()
   where id = p_id and revoked_at is null and (user_id = auth.uid() or my_role() = 'admin');
  if not found then raise exception '취소할 수 있는 키가 아닙니다.'; end if;
end $f$;

-- ai-api 함수(service_role)만 사용: 해시로 계정 찾기
create or replace function public.api_key_resolve(p_hash text) returns uuid
language sql security definer set search_path to 'public' as $f$
  update public.api_keys set last_used_at = now() where key_hash = p_hash and revoked_at is null returning user_id
$f$;

revoke execute on function public.api_key_create(text) from public, anon;
revoke execute on function public.api_key_revoke(uuid) from public, anon;
revoke execute on function public.api_key_resolve(text) from public, anon, authenticated;
grant execute on function public.api_key_create(text) to authenticated;
grant execute on function public.api_key_revoke(uuid) to authenticated;
grant execute on function public.api_key_resolve(text) to service_role;
