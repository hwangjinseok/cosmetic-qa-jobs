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
- `.github/workflows/collect.yml` 한국 시간 09시, 18시에 수집하고 배포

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
