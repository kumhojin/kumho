-- 2026-12-15 보안 수정: 품목 자료(products/itemoff/iteminfo)는 승인된 계정(admin·user·worker)만 읽기
-- 이전: 로그인만 하면(가입만 해도, 역할 none) 읽을 수 있었음
alter policy docs_items_read on public.docs using (
  (col = any (array['products'::text,'itemoff'::text,'iteminfo'::text]))
  and ((select my_role()) = any (array['admin'::text,'user'::text,'worker'::text]))
);
