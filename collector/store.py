"""자료 파일(docs/data)을 쓰는 방법. 수집기는 모두 이것으로 쓴다.

파일을 바로 열어 쓰면, 쓰다가 멈춘 때(단계 시간 초과로 끊김, 저장할 수 없는 글자)에 파일이 비거나 잘린 채 남는다.
그대로 올라가면 다음 실행부터 그 파일을 읽지 못해 수집이 계속 멈춘다.
그래서 옆에 임시 파일(이름 뒤에 .tmp)로 끝까지 쓴 다음 이름을 바꿔 끼운다. 도중에 멈추면 원래 파일이 그대로 남는다.
"""
import os
import time
from pathlib import Path


def write_text(path, text):
    path = Path(path)
    # 반쪽만 남은 이모지처럼 UTF-8 로 적을 수 없는 글자는 ? 로 바꿔 적는다. 그 한 글자 때문에 저장이 통째로 실패하지 않게 한다
    data = text.encode("utf-8", "replace")
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    for left in range(9, -1, -1):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:      # 윈도에서 다른 프로그램이 그 파일을 읽는 중이면 잠깐 거절된다
            if not left:
                raise
            time.sleep(0.3)
