"""하루 한 장 복기 노트 파일(notes/YYYY/MM/YYYY-MM-DD.md)을 DB에서 만들어 저장한다.

각주의 원본은 DB(annotations, day_notes)이고, 노트 파일은 사람이 읽고 백업하기 위한 사본이다.
각주나 메모를 저장할 때마다 그 날짜의 파일을 다시 쓴다.
"""
from .book import CATEGORIES
from .db import ROOT

NOTES_DIR = ROOT / "notes"
SIDE = {"L": "롱", "S": "숏"}


def note_path(date):
    y, m, _ = date.split("-")
    return NOTES_DIR / y / m / f"{date}.md"


def write_day(book, date):
    day = book.day(date)
    if not day or day["date"] != date:
        return None
    p = day["perf"] or {}
    lines = [f"# {date} 복기", ""]
    if p:
        lines += [f"- NAV {p['nav']:,.0f} · 일간 {p['ret_d']:+.2f}% · 누적 {p['ret_cum']:+.2f}% "
                  f"(KOSPI 누적 {p['kospi_cum']:+.2f}%)",
                  f"- Long {p['long']:.2f}% · Short {p['short']:.2f}% · Gross {p['gross']:.2f}% · Net {p['net']:+.2f}%", ""]
    lines += ["## 오늘의 메모", "", day["memo"].strip() or "-", "", "## 매매"]
    if not day["trades"]:
        lines += ["", "매매 없음"]
    for t in day["trades"]:
        lines += ["", f"### [#{t['id']}] {t['time']} {t['name']} {SIDE[t['side']]} {t['action']} "
                      f"{t['qty']:,.0f}주 @ {t['price']:,.0f} (목표비중 {t['weight']:.2f}%)"]
        if t["realized"]:
            lines.append(f"- 확정손익: {t['realized']:+,.0f}")
        lines.append(f"- 전략: {CATEGORIES.get(t['category'], t['category']) if t['category'] else '-'}")
        lines.append(f"- 기술명: {t['techniques'] or '-'}")
        lines.append(f"- 생각: {t['thought'].strip() or '-'}")
    path = note_path(date)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path
