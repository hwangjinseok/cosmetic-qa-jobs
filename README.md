# 화장품 품질 채용

화장품 회사의 품질보증(QA), 품질관리(QC) 채용 공고를 모아 30분마다 회사 10곳씩 돌아가며 갱신하는 사이트.

## 구조

- `docs/` 사이트 화면. GitHub Pages로 공개
- `docs/data/companies.json` 직접 넣는 회사 목록. 회사를 추가하려면 여기에 한 줄 추가
- `docs/data/companies_auto.json` 공고에서 새로 찾은 회사. 수집기가 만듦
- `docs/data/companies_gmp.json` 식약처 화장품 GMP 적합업소. `collector/gmp.py`가 만듦
- `docs/data/company_info.json` 회사별 기업정보(설립, 기업형태, 사원수, 주소, 홈페이지, 인증 표기). `collector/enrich.py`가 만듦
- `docs/data/manual.json` 직접 넣는 공고(자사 채용 사이트에만 올라온 공고)
- `docs/data/postings.json`, `status.json` 수집기가 만드는 파일. 직접 고치지 않음
- `collector/collect.py` 공고 수집기(Playwright). 사람인은 회사별 검색과 화장품 품질 검색, 잡코리아는 화장품 품질 검색. 실패한 회사는 다음 실행에서 먼저 다시 확인(연속 3번까지)
- `collector/kcia.py` 대한화장품협회 회원사 소개에서 회원사 이름, 주소, 홈페이지를 받아 `companies_kcia.json` 으로 만듦
- `collector/enrich.py` 사람인 기업정보와 회사 홈페이지에서 회사 정보를 채움. 한 번 채운 회사는 건너뜀
- `collector/gmp.py` `collector/sources/gmp_날짜.json`(식약처 현황 표)을 회사 목록으로 바꿈. 새 현황이 나오면 표 파일만 바꿔 넣고 실행
- `.github/workflows/collect.yml` 30분마다 수집하고 배포(끝날 때 다음 실행을 스스로 부르고, 정해진 시각 실행은 그 고리가 끊겼을 때의 대비)

## 자기소개서 첨삭 및 면접 준비 (클로드)

- `docs/chat.html`, `docs/chat.js` 탭 화면. 들어갈 때 비밀번호를 한 번 묻고 그 기기에서 기억함. Enter 보내기, 파일 첨부(종류 제한 없음, 20MB까지), 쓰는 중인 답이 바로 보이는 실시간 표시, 멈추기, 다시 받기, 보낸 질문 고치기, 답 쓰는 중에 보낸 질문은 대기열, 대화 검색, 폴더(끌어다 넣기, 폴더 안에서 새 질문). 대화가 다르면 동시에 답을 받음
- `chat-worker/` 중간 서버(Cloudflare Workers 무료 플랜). 비밀번호 확인, 비공개 저장소 `cosmetic-qa-chat`(대화, 서류, 지침, 폴더 목록, 첨부와 결과 파일) 읽고 쓰기, 답변 실행 요청. 답을 쓰는 동안의 진행 상황은 Durable Object(`Live`)에 담아 두고 화면이 1초마다 읽어 감. `.github/workflows/chat-worker.yml`이 배포하고 주소를 `docs/data/chat_api.json`에 적음
- `.github/workflows/answer.yml`, `chat/answer.py` 질문이 오면 Claude Code(구독 토큰)로 답을 써서 비공개 저장소에 저장. Claude는 권한 없는 사용자로 돌고, 쓰는 동안 상태와 글자를 중간 서버로 보냄. 공개 저장소라 대화 내용은 로그에 찍지 않음(횟수와 시간만)
- `chat/office_setup.sh`, `chat/hwp_text.py` 문서 파일(Word, Excel, PowerPoint, PDF, 한글)을 읽고 만들 때 Claude가 쓰는 도구
- AI 티 빼기: `chat/answer.py`의 BASE_PROMPT에 문장 규칙이 있고 지침을 고쳐도 늘 적용됨. 첨삭본과 면접 답변은 `chat/aicheck.py`(작업 폴더에서는 `tools/ai_check.py`)로 번역투, 되풀이, 뻔한 말을 코드로 찾아 그 문장만 고침. 따로 검토와 제출 전 점검에도 후보를 넘김. 항목은 im-not-ai(MIT)와 humanizer(MIT)의 분류를 참고해 자기소개서용으로 다시 고름
- 그릴미(캐묻기): + 메뉴나 첨삭본 아래 점검에서 켜면 질문에 `grill: true`가 붙음. Claude가 "질문" 블록으로 3~5개씩 묻고 화면은 답 칸으로 보여 줌. 앞 답이 질문 블록으로 끝났으면 다음 질문도 이어 가는 것으로 봄(`chatlib.grill_state`). 묻는 방법은 grill-me(mattpocock/skills, MIT)를 참고
- 이어서 물어보기(Q1~Q3): Claude가 답 끝에 쓴 "이어서" 블록을 `chatlib.extract_next`가 떼어 답의 `next`에 저장하고, 화면이 단추로 보여 줌
- 지금 바로 질문하기: 기다리는 질문을 맨 앞으로 옮기고 쓰던 답을 멈춤(`POST /conv/:id/queue/:qid/now`)
- `docs/data/chat_guidelines.md` 기본 지침. 탭의 "지침"에서 고친 내용은 비공개 저장소 `settings.json`에 저장
- 저장소 비밀값: `CLAUDE_CODE_OAUTH_TOKEN`(claude setup-token), `CHAT_GH_TOKEN`(cosmetic-qa-chat 내용 읽기쓰기 + 이 저장소 Actions 쓰기), `CHAT_PASSWORD`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
- `CLAUDE_CODE_OAUTH_TOKEN` 은 만든 날부터 1년 뒤 끝남. 끝나면 탭에 "Claude 연결이 끊겼어요. 토큰을 다시 넣어야 해요"가 뜸. `claude setup-token` 으로 새로 받아 비밀값만 바꾸면 됨
- `CHAT_GH_TOKEN` 을 바꿀 때: 저장소 비밀값을 바꾼 뒤 "첨삭 서버 배포"(chat-worker.yml)를 한 번 돌려 중간 서버에도 넣음. 이 값으로 비밀번호 확인값과 접속 열쇠를 만들기 때문에, 사이트에서 바꿔 둔 비밀번호는 맞지 않게 되고 모든 기기가 다시 잠김. "첨삭 비밀번호 되돌리기"(chat-reset.yml)로 처음 비밀번호(`CHAT_PASSWORD`)로 되돌린 뒤 사이트에서 다시 바꿈

## 이 컴퓨터에서 실행

```
pip install -r collector/requirements.txt
python collector/collect.py
python collector/enrich.py
python -m http.server 8321 --directory docs
```

## 수집 원칙

- 수집기 이름을 밝히고 접속하며 요청 사이에 간격을 둠
- 공고 제목, 접수 기간, 자격, 근무지, 원문 링크만 저장. 본문과 이미지는 저장하지 않음
- 회사 홈페이지는 robots.txt가 허용하는 첫 화면만 한 번 읽음
- 지원은 원문 사이트에서 진행
