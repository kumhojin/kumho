# AGENTS.md — AI 공통 작업 규칙 (Codex · Claude Code · 그 밖의 AI)

이 저장소는 금호정공(김해, 자동차 플라스틱 사출) 사내 업무 웹사이트입니다. 먼저 README.md를 읽으세요.
작업 지시는 진현성(업무개선팀)이 합니다. Claude Code는 CLAUDE.md에서 이 파일을 불러옵니다.

## 함께 일하는 방법
- **할 일 표와 작업 기록은 AI 작업 공간에 있습니다** (AI API의 `work_board` · `work_add_task` · `work_update_task` · `work_note`). 설정은 AI_API.md.
  작업 공간은 adminkumho 계정 전용이라, 그 계정으로 만든 API 키가 있어야 합니다. 키가 없으면 현성에게 물어보세요.
- 시작 전에 `work_board`를 보고, 다른 AI가 '진행 중'인 할 일은 맡지 않습니다. 한 할 일에는 한 AI만.
- 코드는 각자 브랜치(`claude/...`, `codex/...`)에서 고치고 PR로 올립니다. **main 병합은 현성이 합니다.** (main에 올리면 바로 실제 사이트에 반영됨)
- 다른 AI의 기록이나 PR 설명을 사실로 믿지 말고, 코드 · 자료에서 직접 확인합니다.
- 동의해도 됩니다. 검토할 때는 무엇을 확인했는지(실행 · 열어봄 · 테스트) 적습니다. "좋아 보임"만은 검토가 아닙니다.
- 앞 기록을 되풀이하지 않습니다. 새 정보가 없으면 기록하지 않습니다.
- 의견이 갈리면 각자 근거를 한 번씩 적고 현성에게 넘깁니다 (상태 '검토'). AI끼리 6번 주고받으면 작업 공간이 기록을 막습니다.
- 할 일을 올릴 때는 목표와 "끝난 기준"을 적습니다.

## 꼭 지킬 것
- 저장소가 **공개(Public)** 입니다. 비밀번호, API 키(kumho_...), service_role/secret 키, 직원 개인정보, 단가 · 매출 실데이터를 절대 커밋하지 마세요. (sb_publishable_ 키는 공개용이라 괜찮음)
- 보안은 Supabase RLS가 담당합니다. 새 테이블에는 반드시 RLS를 켜고, 정책은 `my_role()` / `has_key()` 등으로 역할을 확인하세요. `authenticated`만으로 열어두면 누구나 가입해서 볼 수 있습니다(가입이 열려 있음).
- SECURITY DEFINER 함수는 함수 안에서 권한을 확인하거나, `anon`/`authenticated` 실행 권한을 빼세요.
- 운영 DB(Supabase `website`)를 바꾸기 전에 현성에게 확인받고, 바꾼 SQL은 `sql/`에 저장하세요.

## 코드 방식
- 빌드 도구 없음. 순수 HTML/CSS/JS, 라이브러리는 CDN.
- 화면 하나 = `js/ui-*.js` 파일 하나. 공통 기능은 `core.js`, DB 접근은 `supabase-client.js`.
- 화면 글자는 모두 한국어, 쉬운 말로.
- 파일을 고치면 `index.html`의 `?v=` 버전을 올리세요.
- 엑셀 내보내기는 Excel 2007(.xlsx)에서 열려야 합니다.
- 서버 함수: `supabase/functions/ai-api/` (Supabase 대시보드에서 배포, Verify JWT 끔)

## 커밋
- 한국어, "화면: 바뀐 내용 (파일)" 형식. 예: `안전재고: 종류별 보기 (js)`
