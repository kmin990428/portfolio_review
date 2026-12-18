"""매매 복기 시스템 실행 파일.

  python tj.py import [파일...]   inbox 폴더(하위 폴더 포함)의 CSV 또는 지정 파일 가져오기
  python tj.py serve [--port 8765] [--no-open]   로컬 대시보드 열기
  python tj.py check              재구성 검증 결과 보기
"""
import argparse
import sys
from pathlib import Path

from journal.book import Book
from journal.db import ROOT, connect
from journal.ingest import import_file

INBOX = ROOT / "inbox"


def cmd_import(args):
    con = connect()
    files = [Path(f) for f in args.files] or sorted(
        p for p in INBOX.rglob("*.csv") if "done" not in p.parts)
    if not files:
        print("가져올 파일이 없습니다. inbox 폴더에 CSV를 넣어 주세요.")
        return
    order = {"performance": 0, "portfolio": 1, "trades": 2}
    results = [import_file(con, f, move_done=args.move) for f in files]
    for r in sorted(results, key=lambda r: order.get(r.get("kind"), 9)):
        if r.get("error"):
            print(f"  ✗ {r['file']}: {r['error']}")
            continue
        extra = f", 건너뜀 {r['skipped']}" if r["skipped"] else ""
        print(f"  ✓ {r['file']} [{r['kind']}] {r['rows']}행 → 신규 {r['new']}{extra}")
    book = Book(con)
    print(f"매매 {len(book.trades):,}건 · 거래일 {len(book.dates)}일 · 포지션 {len(book.episodes)}판")
    report(book)


def report(book):
    if book.check_warnings:
        print("⚠ 확인 필요:")
        for w in book.check_warnings[:20]:
            print("   ", w)
    else:
        n = sum(len(s) for s in book.snaps.values())
        print(f"✓ 재구성 검증 통과 (잔고 파일 {n}종목과 수량 일치)" if n else "잔고 파일이 없어 검증 생략")


def main():
    ap = argparse.ArgumentParser(description="매매 복기 시스템 (로컬 전용)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("import"); p.add_argument("files", nargs="*")
    p.add_argument("--move", action="store_true", help="처리한 파일을 done 폴더로 이동")
    p = sub.add_parser("serve"); p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-open", action="store_true")
    sub.add_parser("check")
    args = ap.parse_args()
    if args.cmd == "import":
        cmd_import(args)
    elif args.cmd == "serve":
        from journal.server import serve
        serve(Book(connect()), args.port, not args.no_open)
    elif args.cmd == "check":
        report(Book(connect()))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
