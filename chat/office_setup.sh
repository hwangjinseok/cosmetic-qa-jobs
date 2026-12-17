#!/usr/bin/env bash
# 첨삭 답변 중 Claude가 문서 파일을 다룰 때 부르는 도구 설치. 같은 실행 안에서는 두 번째부터 바로 끝난다.
#   bash tools/office_setup.sh        파이썬 문서 도구
#   bash tools/office_setup.sh full   + LibreOffice(PDF 변환)와 나눔 글꼴
# Claude는 권한 없는 사용자로 돌기 때문에 파이썬 도구는 자기 홈에 깔고, LibreOffice는 허락된 설치 명령 하나만 쓴다.
mark="$HOME/.office_setup_done"
(
  flock 9
  if [ ! -f "$mark" ]; then
    pkgs="python-docx openpyxl python-pptx pypdf pdfplumber olefile reportlab pandas"
    python3 -m pip install -q --user --disable-pip-version-check --break-system-packages $pkgs >/dev/null 2>&1 \
      || python3 -m pip install -q --user --disable-pip-version-check $pkgs >/dev/null 2>&1
    touch "$mark"
  fi
) 9>"$HOME/.office_setup.lock"
echo "파이썬 문서 도구 준비됨"
if [ "$1" = "full" ]; then
  if ! command -v soffice >/dev/null 2>&1 && [ -x /usr/local/sbin/chat-office-full ]; then
    sudo -n /usr/local/sbin/chat-office-full
  fi
  if command -v soffice >/dev/null 2>&1; then
    echo "LibreOffice와 나눔 글꼴 준비됨 (soffice --headless --convert-to pdf --outdir out 파일, 글꼴 /usr/share/fonts/truetype/nanum/)"
  else
    echo "LibreOffice를 설치하지 못했어요. PDF는 reportlab으로 만들어 주세요"
  fi
fi
echo "준비 끝"
