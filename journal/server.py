"""로컬 전용 웹 서버. 127.0.0.1에만 열리며 외부로 나가는 요청은 없다."""
import json
import threading
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from .book import CATEGORIES, Book
from .notes import write_day

WEB = Path(__file__).resolve().parent / "web"
HOST = "127.0.0.1"


def make_handler(book: Book, port: int):
    lock = threading.Lock()
    allowed_origins = {f"http://{HOST}:{port}", f"http://localhost:{port}"}

    class H(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(WEB), **kw)

        def log_message(self, *a):
            pass

        def end_headers(self):
            # 외부 리소스 차단 + 캐시 금지(로컬이라 매번 최신)
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
            # 글꼴은 크니까 캐시, 나머지는 항상 최신
            self.send_header("Cache-Control", "max-age=604800" if self.path.startswith("/fonts/") else "no-store")
            super().end_headers()

        def _json(self, obj, code=200):
            body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            with lock:
                if u.path == "/api/meta":
                    return self._json(dict(
                        dates=book.dates,
                        perf=[dict(d=d, r=p["ret_cum"], k=p["kospi_cum"], l=p["long"], s=p["short"])
                              for d, p in book.perf.items()],
                        categories=CATEGORIES, techniques=book.all_techniques(),
                        noted=sorted(d for d, c in book.day_counts().items() if c[1] or c[2]),
                        trade_dates=sorted({t["date"] for t in book.trades}),
                        day_counts=book.day_counts(),
                        warnings=book.check_warnings[:20]))
                if u.path == "/api/day":
                    d = book.day(q.get("date") or book.dates[-1])
                    return self._json(d) if d else self._json({"error": "날짜 없음"}, 404)
                if u.path == "/api/stock":
                    return self._json(book.stock(q.get("name", "")))
                if u.path == "/api/stats":
                    return self._json(book.stats())
            if u.path.startswith("/api/"):
                return self._json({"error": "없는 주소"}, 404)
            return super().do_GET()

        def do_POST(self):
            origin = self.headers.get("Origin")
            if origin and origin not in allowed_origins:
                return self._json({"error": "허용되지 않은 출처"}, 403)
            n = int(self.headers.get("Content-Length") or 0)
            if n > 200_000:
                return self._json({"error": "너무 큼"}, 413)
            try:
                data = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self._json({"error": "JSON 아님"}, 400)
            now = datetime.now().isoformat(timespec="seconds")
            u = urlparse(self.path)
            with lock:
                con = book.con
                if u.path == "/api/annotate":
                    tid = int(data["trade_id"])
                    row = con.execute("SELECT date FROM trades WHERE id=?", (tid,)).fetchone()
                    if not row:
                        return self._json({"error": "매매 없음"}, 404)
                    cat = data.get("category", "")
                    if cat not in CATEGORIES:
                        cat = "custom"
                    techs = ",".join(dict.fromkeys(
                        x.strip() for x in str(data.get("techniques", "")).split(",") if x.strip()))
                    with con:
                        con.execute(
                            "INSERT INTO annotations(trade_id,category,techniques,thought,updated_at) VALUES(?,?,?,?,?) "
                            "ON CONFLICT(trade_id) DO UPDATE SET category=excluded.category, "
                            "techniques=excluded.techniques, thought=excluded.thought, updated_at=excluded.updated_at",
                            (tid, cat, techs, str(data.get("thought", "")), now))
                    book.ann[tid] = dict(trade_id=tid, category=cat, techniques=techs,
                                         thought=str(data.get("thought", "")), updated_at=now)
                    write_day(book, row["date"])
                    return self._json({"ok": True, "saved_at": now, "techniques": book.all_techniques()})
                if u.path == "/api/memo":
                    d = data["date"]
                    with con:
                        con.execute("INSERT INTO day_notes(date,memo,updated_at) VALUES(?,?,?) "
                                    "ON CONFLICT(date) DO UPDATE SET memo=excluded.memo, updated_at=excluded.updated_at",
                                    (d, str(data.get("memo", "")), now))
                    book.memos[d] = str(data.get("memo", ""))
                    write_day(book, d)
                    return self._json({"ok": True, "saved_at": now})
            return self._json({"error": "없는 주소"}, 404)

    return H


def serve(book: Book, port=8765, open_browser=True):
    httpd = ThreadingHTTPServer((HOST, port), make_handler(book, port))
    url = f"http://{HOST}:{port}"
    print(f"복기 대시보드: {url}  (이 PC에서만 열림, 종료는 Ctrl+C)")
    if open_browser:
        import webbrowser
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
