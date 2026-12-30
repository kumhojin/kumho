-- 현재 재고 · 창고별 재고 통째로 바꾸기 (2026-12-22)
-- 1) stock_now_replace: 'DELETE requires a WHERE clause' 오류로 안전재고 화면의 재고 엑셀 올리기가 안 되던 것 고침
--    (Supabase의 safeupdate가 WHERE 없는 DELETE를 막음 → where true)
-- 2) stock_wh_replace: 창고별 재고(stock_wh)를 같은 방식으로 통째로 바꾸는 함수 (권한: 안전재고)

create or replace function public.stock_now_replace(p_rows jsonb, p_file text, p_as_of date)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n int;
begin
  if not has_key('safety') then raise exception '안전재고 권한이 없습니다'; end if;
  delete from public.stock_now where true;
  insert into public.stock_now(item_code, item_name, spec, qty, as_of, file_name, updated_by)
  select distinct on (x->>'ic') x->>'ic', nullif(x->>'iname',''), nullif(x->>'spec',''),
         coalesce((x->>'qty')::numeric, 0), p_as_of, p_file, my_username()
  from jsonb_array_elements(p_rows) x where coalesce(x->>'ic','') <> '';
  get diagnostics n = row_count;
  return n;
end $function$;

create or replace function public.stock_wh_replace(p_rows jsonb, p_as_of date)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n int;
begin
  if not has_key('safety') then raise exception '안전재고 권한이 없습니다'; end if;
  delete from public.stock_wh where true;
  insert into public.stock_wh(item_code, item_name, spec, wh, qty, as_of)
  select x->>'item_code', max(nullif(x->>'item_name','')), max(nullif(x->>'spec','')), x->>'wh',
         sum(coalesce((x->>'qty')::numeric, 0)), p_as_of
  from jsonb_array_elements(p_rows) x
  where coalesce(x->>'item_code','') <> '' and coalesce(x->>'wh','') <> ''
  group by x->>'item_code', x->>'wh';  -- 기본키 (item_code, wh)
  get diagnostics n = row_count;
  return n;
end $function$;

revoke execute on function public.stock_now_replace(jsonb, text, date) from anon;
revoke execute on function public.stock_wh_replace(jsonb, date) from public, anon;
grant execute on function public.stock_wh_replace(jsonb, date) to authenticated;
