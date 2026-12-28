"""첨삭 탭 로컬 시험용 서버.

docs/ 를 그대로 내보내되, chat.html 과 pharma/chat.html 에 시험 스크립트(boot.js)를 끼우고, 중간 서버 주소를 이 서버로 돌린다.
boot.js 가 실제 worker.js 를 브라우저 안에서 돌리고, GitHub 와 답변 실행기만 가짜로 흉내 낸다.
"""
import re
import http.server
import json
import os
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8791
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
DOCS = os.path.join(REPO, "docs")
WORKER = os.path.join(REPO, "chat-worker", "worker.js")


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=DOCS, **k)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass

    def send_bytes(self, data, ctype):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/data/chat_api.json":
            return self.send_bytes(json.dumps({"url": "http://localhost:%d" % PORT}).encode(), "application/json")
        if path in ("/chat.html", "/pharma/chat.html"):
            html = open(os.path.join(DOCS, path[1:]), encoding="utf-8").read()
            html = re.sub(r'(<script src="(?:\.\./)?app\.js[^"]*"></script>)', r'<script src="/__t/boot.js"></script>\n\1', html, count=1)
            return self.send_bytes(html.encode("utf-8"), "text/html; charset=utf-8")
        if path == "/__w/worker.js":
            js = open(WORKER, encoding="utf-8").read()
            js = js.replace('import { DurableObject } from "cloudflare:workers";', "const DurableObject = globalThis.__DO;")
            return self.send_bytes(js.encode("utf-8"), "text/javascript; charset=utf-8")
        if path.startswith("/__t/"):
            name = os.path.basename(path)
            return self.send_bytes(open(os.path.join(HERE, name), "rb").read(), "text/javascript; charset=utf-8")
        return super().do_GET()


# 브라우저 여러 개가 한꺼번에 붙어도 연결이 거절되지 않게 대기 줄을 넉넉히 둔다(기본값 5)
http.server.ThreadingHTTPServer.request_queue_size = 64
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
