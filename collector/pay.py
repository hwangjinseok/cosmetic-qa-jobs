"""사람인 기업정보의 연봉 탭에서 평균연봉(사람인 추정치)을 읽어 company_info.json 에 넣는다.

- 로그인 없이 보이는 평균, 최저, 최고만 읽는다. 대졸초임은 로그인해야 보여서 읽지 않는다.
- 한 번 읽은 회사는 90일 뒤에 다시 읽는다. 접근을 거절하면(403, 429) 그 자리에서 멈춘다.
- 한 회사를 못 읽으면 그 회사는 며칠 뒤로 미루고 다음 회사로 넘어간다(한 회사 때문에 뒤의 회사가 계속 밀리지 않게).
  연달아 세 곳을 못 읽으면 사람인에 접속이 안 되는 것으로 보고 멈춘다.
"""
import argparse
import json
import re
import sys
import time
import urllib.parse
from datetime import datetime, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import collect  # noqa: E402
import store  # noqa: E402

PAY_URL = "https://www.saramin.co.kr/zf_user/company-info/view-inner-salary?csn={csn}"
YEAR = re.compile(r'<p class="info_title">\s*(\d{4})년 평균연봉')
AVG = re.compile(r'<p class="average_currency">\s*<em>([\d,]+)</em>')
LOW = re.compile(r'<span class="min_txt">\s*<em>([\d,]+)</em>')
HIGH = re.compile(r'<span class="max_txt">\s*<em>([\d,]+)</em>')
AGAIN_DAYS = 90
RETRY_DAYS = 7     # 못 읽은 회사를 다시 읽어 보기까지 두는 날 수
STOP_AFTER = 3     # 연달아 이만큼 못 읽으면 멈춘다


def read_pay(page, csn):
    resp = collect.fetch(page, PAY_URL.format(csn=urllib.parse.quote(csn)))
    if resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status}")
    html = page.content()
    avg, year = AVG.search(html), YEAR.search(html)
    if not avg or not year or avg.group(1) == "0":
        return None
    low, high = LOW.search(html), HIGH.search(html)
    return {"year": int(year.group(1)), "avg": avg.group(1), "min": low.group(1) if low else "", "max": high.group(1) if high else ""}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=10)
    ap.add_argument("--out", default="", help="company_info.json 대신 이 파일에 {id: 결과} 로 모은다")
    args = ap.parse_args()
    info = collect.load("company_info.json", {})
    side = json.loads(Path(args.out).read_text(encoding="utf-8")) if args.out and Path(args.out).exists() else {}
    today = datetime.now(collect.KST).date()
    old = (today - timedelta(days=AGAIN_DAYS)).isoformat()
    wait = (today - timedelta(days=RETRY_DAYS)).isoformat()
    need = [(cid, v) for cid, v in info.items() if v.get("csn") and v.get("pay_checked", "") < old and cid not in side
            and v.get("pay_tried", "") <= wait]
    need.sort(key=lambda x: x[1].get("pay_checked", ""))
    done, failed, streak, stopped = 0, 0, 0, ""
    with sync_playwright() as p:
        browser = collect.launch(p)
        page = collect.open_page(browser)
        for cid, v in need[: args.limit]:
            try:
                pay = read_pay(page, v["csn"])
            except Exception as e:
                msg = str(e).splitlines()[0][:100]
                print("FAIL 평균연봉", cid, msg, flush=True)
                if re.search(r"HTTP (403|429)", msg):
                    stopped = "접근을 거절해 멈춤"
                    break
                # 이 회사는 며칠 뒤에 다시 본다. 적어 두지 않으면 매번 맨 앞에서 같은 회사에 막힌다
                if not args.out:
                    v["pay_tried"] = today.isoformat()
                failed += 1
                streak += 1
                if streak >= STOP_AFTER:
                    stopped = "연속 실패로 멈춤"
                    break
                time.sleep(collect.DELAY_SEC)
                continue
            streak = 0
            rec = {"pay": pay, "pay_checked": today.isoformat()}
            if args.out:
                side[cid] = rec
                store.write_text(args.out, json.dumps(side, ensure_ascii=False))
            else:
                v.pop("pay_tried", None)
                v.update(rec)
            done += 1
            time.sleep(collect.DELAY_SEC)
        browser.close()
    if not args.out and (done or failed):
        collect.save("company_info.json", info)
    print(f"평균연봉 {done}곳 확인, 실패 {failed}곳, 남은 회사 {max(len(need) - done - failed, 0)}곳", stopped)
    if stopped:
        sys.exit(1)   # 워크플로에서 이 단계가 실패로 보이게 한다


if __name__ == "__main__":
    main()
