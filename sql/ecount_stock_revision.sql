-- 재고 행이나 삭제 내역 대신 변경 번호와 자동 갱신 상태만 Realtime에 공개한다.
-- 운영 적용 전 기존 my_role(), has_key(text), 재고 조회 권한을 확인한다.
begin;
create table if not exists public.ec_stock_revision (
  id smallint primary key check (id = 1),
  revision bigint not null default 0
);
alter table public.ec_stock_revision add column if not exists last_sync_at timestamptz;
alter table public.ec_stock_revision add column if not exists sync_failed boolean not null default false;
alter table public.ec_stock_revision enable row level security;
revoke all on public.ec_stock_revision from public, anon, authenticated;
grant select on public.ec_stock_revision to authenticated;
drop policy if exists ec_stock_revision_read on public.ec_stock_revision;
create policy ec_stock_revision_read on public.ec_stock_revision
  for select to authenticated using (
    (select public.my_role()) in ('admin', 'user')
    and ((select public.has_key('safety')) or (select public.has_key('stockEdit')))
  );
insert into public.ec_stock_revision(id) values(1) on conflict do nothing;

-- 수동 수정과 검증은 자동 수집 시각을 바꾸지 않는다. 실행 로그 자체는 공개하지 않는다.
create or replace function public.ecount_stock_sync_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ec_stock_revision
     set last_sync_at = case when new.status='success' then new.finished_at else last_sync_at end,
         sync_failed = new.status='failed'
   where id=1;
  return null;
end $$;
revoke all on function public.ecount_stock_sync_status() from public, anon, authenticated;
drop trigger if exists ec_stock_sync_status on public.ec_sync_runs;
create trigger ec_stock_sync_status after update of status on public.ec_sync_runs
  for each row when (new.mode='apply' and old.status='running' and new.status in ('success','failed'))
  execute function public.ecount_stock_sync_status();

create or replace function public.ecount_stock_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ec_stock_revision set revision = revision + 1 where id = 1;
  return null;
end $$;
revoke all on function public.ecount_stock_changed() from public, anon, authenticated;

-- 문장 단위로 변경하므로 수천 행을 넣어도 행별 알림은 발생하지 않는다.
-- 재고 변경이 롤백되면 변경 번호도 함께 복구된다.
drop trigger if exists ec_stock_wh_changed on public.stock_wh;
create trigger ec_stock_wh_changed after insert or update or delete or truncate
  on public.stock_wh for each statement execute function public.ecount_stock_changed();
drop trigger if exists ec_stock_now_changed on public.stock_now;
create trigger ec_stock_now_changed after insert or update or delete or truncate
  on public.stock_now for each statement execute function public.ecount_stock_changed();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'ec_stock_revision') then
    alter publication supabase_realtime add table public.ec_stock_revision;
  end if;
end $$;
commit;
