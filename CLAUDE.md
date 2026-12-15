# CLAUDE.md — 작업 규칙 (Claude · Codex 공통, AGENTS.md도 같은 내용)

이 저장소는 금호정공 사내 업무 웹사이트입니다. 먼저 README.md를 읽으세요.

## 꼭 지킬 것
- 저장소가 **공개(Public)** 입니다. 비밀번호, API 키, service_role 키, 직원 개인정보, 단가·매출 실데이터를 절대 커밋하지 마세요. (anon 키는 공개용이라 괜찮음)
- 보안은 Supabase RLS가 담당합니다. 새 테이블에는 반드시 RLS를 켜고, 정책은 `my_role()` / `has_key()` 등으로 역할을 확인하세요. `authenticated`만으로 열어두면 누구나 가입해서 볼 수 있습니다(가입이 열려 있음).
- SECURITY DEFINER 함수는 함수 안에서 권한을 확인하거나, `anon`/`authenticated` 실행 권한을 빼세요.
- 운영 DB(Supabase `website`)를 바꾸기 전에 사람에게 확인받고, 바꾼 SQL은 `sql/`에 저장하세요.

## 코드 방식
- 빌드 도구 없음. 순수 HTML/CSS/JS, 라이브러리는 CDN.
- 화면 하나 = `js/ui-*.js` 파일 하나. 공통 기능은 `core.js`, DB 접근은 `supabase-client.js`.
- 화면 글자는 모두 한국어, 쉬운 말로.
- 파일을 고치면 `index.html`의 `?v=` 버전을 올리세요.
- 엑셀 내보내기는 Excel 2007(.xlsx)에서 열려야 합니다.

## 커밋
- 한국어, "화면: 바뀐 내용 (파일)" 형식. 예: `안전재고: 종류별 보기 (js)`
