-- 로그인 화면 '업무개선팀과 대화' 메시지 (2026-12-28, 현성 확인)
-- 로그인 안 한 사람도 보내기만 할 수 있음 (team_message_send 함수로만). 읽기 · 처리는 관리자만.

create table if not exists public.team_messages (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 30),
  dept text check (char_length(dept) <= 30),
  kind text check (char_length(kind) <= 20),
  contact text check (char_length(contact) <= 40),
  body text not null check (char_length(body) between 2 and 1000),
  sender_uid uuid,                       -- 로그인한 상태에서 보냈으면 그 계정
  status text not null default '새 메시지' check (status in ('새 메시지','처리 중','끝남')),
  memo text check (char_length(memo) <= 1000),  -- 업무개선팀 처리 메모 (보낸 사람에게는 안 보임)
  handled_by text,
  handled_at timestamptz
);
alter table public.team_messages enable row level security;

-- 읽기 · 처리: 관리자만. 넣기 정책은 없음 (아래 함수로만 넣음)
drop policy if exists team_messages_admin_read on public.team_messages;
create policy team_messages_admin_read on public.team_messages for select to authenticated
  using ((select my_role()) = 'admin');
drop policy if exists team_messages_admin_update on public.team_messages;
create policy team_messages_admin_update on public.team_messages for update to authenticated
  using ((select my_role()) = 'admin') with check ((select my_role()) = 'admin');
revoke all on public.team_messages from anon;
revoke insert, delete on public.team_messages from authenticated;

-- 보내기: 길이 확인, 함정 칸(사람에게는 안 보임)이 채워지면 무시, 너무 많이 오면 잠시 막음
create or replace function public.team_message_send(p_name text, p_dept text, p_kind text, p_contact text, p_body text, p_trap text default '')
returns boolean language plpgsql security definer set search_path to 'public' as $function$
declare v_name text := btrim(coalesce(p_name,'')); v_body text := btrim(coalesce(p_body,''));
begin
  if coalesce(p_trap,'') <> '' then return true; end if;   -- 자동 프로그램: 조용히 버림
  if char_length(v_name) < 1 or char_length(v_name) > 30 then raise exception '이름을 1~30자로 적어 주세요'; end if;
  if char_length(v_body) < 2 or char_length(v_body) > 1000 then raise exception '내용을 2~1000자로 적어 주세요'; end if;
  if (select count(*) from public.team_messages where created_at > now() - interval '10 minutes') >= 30 then
    raise exception '메시지가 많이 와서 잠시 막았습니다. 10분 뒤에 다시 보내 주세요';
  end if;
  if exists (select 1 from public.team_messages where name = v_name and body = v_body and created_at > now() - interval '10 minutes') then
    return true;  -- 같은 내용 두 번 누름
  end if;
  insert into public.team_messages(name, dept, kind, contact, body, sender_uid)
  values (v_name, left(nullif(btrim(coalesce(p_dept,'')),''),30), left(nullif(btrim(coalesce(p_kind,'')),''),20),
          left(nullif(btrim(coalesce(p_contact,'')),''),40), v_body, auth.uid());
  return true;
end $function$;
revoke all on function public.team_message_send(text,text,text,text,text,text) from public;
grant execute on function public.team_message_send(text,text,text,text,text,text) to anon, authenticated;
