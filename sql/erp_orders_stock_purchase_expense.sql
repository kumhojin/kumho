-- 주문 · 재고 · 구매 · 경비 (2026-12-29, 현성 확인)
-- 사람 이름은 공개 저장소에 넣지 않음: approval_roles의 person_name · username은 DB에서 관리 › 결재선 화면으로 채움.

-- ===== 1. 주문: 고객사 주문 방식 · 단계 =====
alter table public.partners add column if not exists order_type text check (order_type in ('fill','request'));   -- fill = 재고 채워주기, request = 요청 출하
alter table public.partners add column if not exists order_channel text check (char_length(order_channel) <= 60); -- 메일 발주서 / 포털 / 전화 등

alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status = any (array['접수','생산중','출하완료','계산서 발행','수금 완료','취소']));

-- 재고 채워주기 고객: 품목별 약속한 최소 · 최대, 고객이 알려준 재고
create table if not exists public.customer_stock (
  partner_code text not null,
  item_code text not null,
  item_name text, spec text,
  min_qty numeric check (min_qty >= 0),
  max_qty numeric check (max_qty >= 0),
  their_qty numeric,              -- 고객이 알려준 고객사 재고
  their_at date,                  -- 그 재고를 알려준 날
  memo text check (char_length(memo) <= 300),
  updated_by text, updated_at timestamptz not null default now(),
  primary key (partner_code, item_code)
);
alter table public.customer_stock enable row level security;
drop policy if exists cs_read on public.customer_stock;
create policy cs_read on public.customer_stock for select to authenticated using ((select my_role()) in ('admin','user'));
drop policy if exists cs_write on public.customer_stock;
create policy cs_write on public.customer_stock for all to authenticated
  using ((select can_edit('생산관리팀'))) with check ((select can_edit('생산관리팀')));
revoke all on public.customer_stock from anon;

-- ===== 2. 재고: 순환 재고조사 (실제 센 수량 vs 이카운트) =====
create table if not exists public.cycle_counts (
  id bigint generated always as identity primary key,
  counted_on date not null default current_date,
  item_code text not null, item_name text, spec text,
  wh text not null,
  location text check (char_length(location) <= 40),
  counted_qty numeric not null,
  ecount_qty numeric,             -- 세는 순간 사이트에 있던 이카운트 재고 (stock_wh)
  memo text check (char_length(memo) <= 300),
  counted_by text, created_at timestamptz not null default now()
);
alter table public.cycle_counts enable row level security;
drop policy if exists cc_read on public.cycle_counts;
create policy cc_read on public.cycle_counts for select to authenticated using ((select my_role()) in ('admin','user'));
drop policy if exists cc_write on public.cycle_counts;
create policy cc_write on public.cycle_counts for insert to authenticated
  with check ((select can_edit('생산관리팀')) and counted_by = (select my_username()));
drop policy if exists cc_del on public.cycle_counts;
create policy cc_del on public.cycle_counts for delete to authenticated
  using ((select can_edit('생산관리팀')) and (counted_by = (select my_username()) or (select my_role()) = 'admin'));
revoke all on public.cycle_counts from anon;

-- ===== 3. 결재선 (조직도) =====
-- key: ceo · jeonmu · sangmu_sales · silj · sangmu_dev · lead_<팀>. username = 사이트 계정 (관리자가 연결)
create table if not exists public.approval_roles (
  key text primary key,
  title text not null,
  person_name text,
  username text,
  sort int not null default 0,
  updated_at timestamptz not null default now()
);
-- 사이트 부서(profiles.team) → 조직도 팀과 결재 단계(키 순서)
create table if not exists public.approval_lines (
  site_team text primary key,
  org_team text not null,
  steps text[] not null,
  updated_at timestamptz not null default now()
);
alter table public.approval_roles enable row level security;
alter table public.approval_lines enable row level security;
drop policy if exists ar_read on public.approval_roles;
create policy ar_read on public.approval_roles for select to authenticated using ((select my_role()) in ('admin','user'));
drop policy if exists ar_write on public.approval_roles;
create policy ar_write on public.approval_roles for all to authenticated using ((select my_role()) = 'admin') with check ((select my_role()) = 'admin');
drop policy if exists al_read on public.approval_lines;
create policy al_read on public.approval_lines for select to authenticated using ((select my_role()) in ('admin','user'));
drop policy if exists al_write on public.approval_lines;
create policy al_write on public.approval_lines for all to authenticated using ((select my_role()) = 'admin') with check ((select my_role()) = 'admin');
revoke all on public.approval_roles, public.approval_lines from anon;

insert into public.approval_roles(key, title, sort) values
  ('ceo','대표이사',1),('jeonmu','전무이사',2),('sangmu_sales','상무이사 (영업)',3),('silj','실장 (금형)',4),('sangmu_dev','상무이사 (개발)',5),
  ('lead_경영지원팀','경영지원팀 팀장',10),('lead_업무개선팀','업무개선팀 팀장',11),('lead_생산팀','생산팀 팀장',12),('lead_생산관리팀','생산관리팀 팀장',13),
  ('lead_품질경영팀','품질경영팀 팀장',14),('lead_금형사업팀','금형사업팀 팀장',15),('lead_개발연구팀','개발연구팀 팀장',16)
on conflict (key) do nothing;
insert into public.approval_lines(site_team, org_team, steps) values
  ('총무팀','경영지원팀',array['lead_경영지원팀','jeonmu','ceo']),
  ('본사','업무개선팀',array['lead_업무개선팀','jeonmu','ceo']),
  ('생산','생산팀',array['lead_생산팀','ceo']),
  ('생산관리팀','생산관리팀',array['lead_생산관리팀','ceo']),
  ('품질','품질경영팀',array['lead_품질경영팀','ceo']),
  ('계발','개발연구팀',array['lead_개발연구팀','sangmu_dev','ceo']),
  ('금형','금형사업팀',array['silj','ceo']),          -- 조직도에 금형사업팀 팀장 표시 없음
  ('영업','영업팀',array['sangmu_sales','ceo'])
on conflict (site_team) do nothing;

create or replace function public.is_approver(p_key text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.approval_roles where key = p_key and username is not null and username = (select my_username()))
$$;
revoke all on function public.is_approver(text) from public, anon;
grant execute on function public.is_approver(text) to authenticated;

-- ===== 4. 구매 기록 (자재가 발주 → 전무 · 사장 승인, 발주 전이든 후든) =====
-- 칸은 이카운트 구매입력과 같게: 일자 · 거래처 · 품목코드 · 품목명 · 규격 · 수량 · 단가 · 공급가액 · 부가세 · 합계 · 입고창고 · 적요
create table if not exists public.purchases (
  id bigint generated always as identity primary key,
  ordered_on date not null default current_date,
  partner_code text, partner_name text not null,
  item_code text, item_name text not null, spec text,
  qty numeric not null check (qty > 0),
  price numeric, supply numeric, vat numeric, total numeric,
  wh text, memo text check (char_length(memo) <= 300),
  status text not null default '발주' check (status in ('발주','입고 완료','취소')),
  jeonmu_by text, jeonmu_at timestamptz, jeonmu_ok boolean,
  ceo_by text, ceo_at timestamptz, ceo_ok boolean,
  author text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.purchases enable row level security;
drop policy if exists pu_read on public.purchases;
create policy pu_read on public.purchases for select to authenticated
  using ((select my_role()) = 'admin' or (select can_edit('생산관리팀')) or (select is_approver('jeonmu')) or (select is_approver('ceo')));
drop policy if exists pu_insert on public.purchases;
create policy pu_insert on public.purchases for insert to authenticated
  with check ((select can_edit('생산관리팀')) and author = (select my_username()) and jeonmu_by is null and ceo_by is null);
drop policy if exists pu_update on public.purchases;
create policy pu_update on public.purchases for update to authenticated
  using ((select can_edit('생산관리팀')) or (select my_role()) = 'admin') with check ((select can_edit('생산관리팀')) or (select my_role()) = 'admin');
revoke all on public.purchases from anon;

-- 승인은 이 함수로만 (승인 칸은 직접 못 고치게 아래 트리거가 막음)
create or replace function public.purchase_approve(p_id bigint, p_role text, p_ok boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if p_role not in ('jeonmu','ceo') then raise exception '잘못된 결재 단계'; end if;
  if not is_approver(p_role) then raise exception '이 단계를 승인할 권한이 없습니다'; end if;
  perform set_config('kumho.approving','1',true);
  if p_role = 'jeonmu' then update public.purchases set jeonmu_by = my_username(), jeonmu_at = now(), jeonmu_ok = p_ok, updated_at = now() where id = p_id;
  else update public.purchases set ceo_by = my_username(), ceo_at = now(), ceo_ok = p_ok, updated_at = now() where id = p_id; end if;
  if not found then raise exception '구매 기록을 찾지 못했습니다'; end if;
end $function$;
revoke all on function public.purchase_approve(bigint,text,boolean) from public, anon;
grant execute on function public.purchase_approve(bigint,text,boolean) to authenticated;

create or replace function public.purchases_guard() returns trigger language plpgsql as $function$
begin
  if coalesce(current_setting('kumho.approving', true),'') <> '1' and
     (new.jeonmu_by is distinct from old.jeonmu_by or new.jeonmu_at is distinct from old.jeonmu_at or new.jeonmu_ok is distinct from old.jeonmu_ok or
      new.ceo_by is distinct from old.ceo_by or new.ceo_at is distinct from old.ceo_at or new.ceo_ok is distinct from old.ceo_ok) then
    raise exception '승인 칸은 승인 버튼으로만 바꿀 수 있습니다';
  end if;
  return new;
end $function$;
drop trigger if exists purchases_guard on public.purchases;
create trigger purchases_guard before update on public.purchases for each row execute function public.purchases_guard();

-- ===== 5. 경비 청구 (법인카드 + 영수증 → 결재선 순서대로 → 경영지원팀 처리) =====
create table if not exists public.expenses (
  id bigint generated always as identity primary key,
  spent_on date not null,
  account_title text not null check (char_length(account_title) <= 30),  -- 계정과목
  vendor text check (char_length(vendor) <= 60),                          -- 사용처
  amount numeric not null check (amount > 0),                            -- 합계 (부가세 포함)
  vat numeric check (vat >= 0),
  pay_method text not null check (pay_method in ('법인카드','개인 결제')),
  purpose text not null check (char_length(purpose) between 2 and 500),
  receipt_path text,
  requester text not null, requester_name text, site_team text, org_team text,
  steps jsonb not null default '[]',      -- [{key,title,username,decision,at,comment}]
  step int not null default 0,            -- 지금 결재할 단계 (steps 길이와 같으면 결재 끝)
  status text not null default '결재 중' check (status in ('결재 중','반려','결재 완료','처리 완료')),
  processed_by text, processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.expenses enable row level security;
drop policy if exists ex_read on public.expenses;
create policy ex_read on public.expenses for select to authenticated using (
  requester = (select my_username()) or (select my_role()) = 'admin' or (select can_edit('총무팀'))
  or exists (select 1 from jsonb_array_elements(steps) s where s->>'username' = (select my_username())));
revoke all on public.expenses from anon;
revoke insert, update, delete on public.expenses from authenticated;   -- 넣기 · 결재 · 처리는 아래 함수로만

create or replace function public.expense_submit(p_spent_on date, p_account text, p_vendor text, p_amount numeric, p_vat numeric,
  p_pay text, p_purpose text, p_receipt text)
returns bigint language plpgsql security definer set search_path to 'public' as $function$
declare me record; line record; v_steps jsonb := '[]'; k text; r record; v_id bigint;
begin
  select username, name, team, role into me from public.profiles where id = auth.uid();
  if me.username is null or me.role not in ('admin','user','worker') then raise exception '로그인이 필요합니다'; end if;
  select * into line from public.approval_lines where site_team = me.team;
  if line is null then select * into line from public.approval_lines where site_team = '본사'; end if;
  foreach k in array line.steps loop
    select * into r from public.approval_roles where key = k;
    if r.username is null then raise exception '결재선이 아직 다 연결되지 않았습니다 (%). 관리자에게 알려 주세요', r.title; end if;
    if r.username <> me.username then   -- 본인 단계는 건너뜀
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('key',k,'title',r.title,'username',r.username));
    end if;
  end loop;
  if p_receipt is not null and p_receipt not like me.username || '/%' then raise exception '영수증 파일 위치가 잘못됐습니다'; end if;
  insert into public.expenses(spent_on, account_title, vendor, amount, vat, pay_method, purpose, receipt_path,
    requester, requester_name, site_team, org_team, steps, step, status)
  values (p_spent_on, p_account, nullif(btrim(p_vendor),''), p_amount, p_vat, p_pay, btrim(p_purpose), p_receipt,
    me.username, me.name, me.team, line.org_team, v_steps, 0, case when jsonb_array_length(v_steps) = 0 then '결재 완료' else '결재 중' end)
  returning id into v_id;
  return v_id;
end $function$;

create or replace function public.expense_decide(p_id bigint, p_ok boolean, p_comment text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare e record; cur jsonb; n int;
begin
  select * into e from public.expenses where id = p_id for update;
  if e is null then raise exception '경비 청구를 찾지 못했습니다'; end if;
  if e.status <> '결재 중' then raise exception '이미 결재가 끝난 청구입니다'; end if;
  cur := e.steps -> e.step;
  if cur is null or cur->>'username' <> my_username() then raise exception '지금 결재할 차례가 아닙니다'; end if;
  n := jsonb_array_length(e.steps);
  update public.expenses set
    steps = jsonb_set(steps, array[e.step::text], cur || jsonb_build_object('decision', case when p_ok then '승인' else '반려' end,
             'at', now(), 'comment', nullif(btrim(coalesce(p_comment,'')),''))),
    step = case when p_ok then e.step + 1 else e.step end,
    status = case when not p_ok then '반려' when e.step + 1 >= n then '결재 완료' else '결재 중' end
  where id = p_id;
end $function$;

create or replace function public.expense_process(p_id bigint)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not (can_edit('총무팀') or my_role() = 'admin') then raise exception '경영지원팀(총무팀) 고치기 권한이 필요합니다'; end if;
  update public.expenses set status = '처리 완료', processed_by = my_username(), processed_at = now() where id = p_id and status = '결재 완료';
  if not found then raise exception '결재 완료된 청구만 처리할 수 있습니다'; end if;
end $function$;
revoke all on function public.expense_submit(date,text,text,numeric,numeric,text,text,text) from public, anon;
revoke all on function public.expense_decide(bigint,boolean,text) from public, anon;
revoke all on function public.expense_process(bigint) from public, anon;
grant execute on function public.expense_submit(date,text,text,numeric,numeric,text,text,text) to authenticated;
grant execute on function public.expense_decide(bigint,boolean,text) to authenticated;
grant execute on function public.expense_process(bigint) to authenticated;

-- 영수증 사진: 비공개 저장소. 올리기는 본인 폴더(<계정>/...)에만, 보기는 그 청구를 볼 수 있는 사람만
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts','receipts',false,8388608,array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;
drop policy if exists receipts_insert on storage.objects;
create policy receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select my_username()));
drop policy if exists receipts_read on storage.objects;
create policy receipts_read on storage.objects for select to authenticated using (
  bucket_id = 'receipts' and (
    (storage.foldername(name))[1] = (select my_username())
    or exists (select 1 from public.expenses e where e.receipt_path = storage.objects.name)   -- expenses RLS가 볼 수 있는 사람을 거름
  ));
