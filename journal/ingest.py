"""증권사 파일 가져오기.

현재 지원: 모투증권(가칭) 내보내기 CSV 3종
  - 매매내역  : 매매일자, 시간, 종목명, Position, 매매내역, 비중, 수량, 체결가, 금액, 확정수익(손실)
  - 포트폴리오: No., Position, 분류, 종목코드, 종목명, 현재가, 매입가, 보유수량, NAV %, 수익률, 평가손익, 보유금액
  - 성과      : 일자, NAV, 일별수익률, 누적수익률, KOSPI 누적수익률, KOSPI 지수, 누적수익금, Long, Short, Gross, Net
파일 종류는 머리줄로 판별한다. 다른 증권사는 ALIASES에 별칭을 추가해 맞춘다.
"""
import csv
import hashlib
import re
import shutil
from collections import Counter
from datetime import datetime
from pathlib import Path

# 표준 필드 -> 머리줄 별칭
ALIASES = {
    "trades": {
        "date": ["매매일자", "거래일자", "체결일자", "일자"],
        "time": ["시간", "체결시간"],
        "name": ["종목명"],
        "side": ["Position", "포지션"],
        "action": ["매매내역", "매매구분", "구분"],
        "weight": ["비중"],
        "qty": ["수량", "체결수량"],
        "price": ["체결가", "체결단가", "단가"],
        "amount": ["금액", "체결금액"],
        "realized": ["확정수익(손실)", "실현손익", "확정손익"],
    },
    "portfolio": {
        "side": ["Position", "포지션"],
        "sector": ["분류", "섹터"],
        "code": ["종목코드"],
        "name": ["종목명"],
        "price": ["현재가"],
        "avg_price": ["매입가", "평균단가"],
        "qty": ["보유수량", "잔고수량"],
        "nav_pct": ["NAV %", "NAV%", "비중"],
        "ret_pct": ["수익률"],
        "pnl": ["평가손익"],
        "value": ["보유금액", "평가금액"],
    },
    "performance": {
        "date": ["일자"],
        "nav": ["NAV"],
        "ret_d": ["일별수익률"],
        "ret_cum": ["누적수익률"],
        "kospi_cum": ["KOSPI 누적수익률"],
        "kospi": ["KOSPI 지수"],
        "pnl_cum": ["누적수익금"],
        "long": ["Long"],
        "short": ["Short"],
        "gross": ["Gross"],
        "net": ["Net"],
    },
}
# 종류 판별에 꼭 있어야 하는 필드
REQUIRED = {
    "trades": ["date", "name", "side", "action", "qty", "price"],
    "portfolio": ["name", "side", "qty", "avg_price"],
    "performance": ["date", "nav"],
}

LONG_ACTIONS = {"신규편입": 1, "추가매수": 1, "일부매도": -1, "전량매도": -1}
SHORT_ACTIONS = {"신규숏": 1, "숏증가": 1, "숏축소": -1, "숏커버": -1}
ACTION_SIGN = {**LONG_ACTIONS, **SHORT_ACTIONS}


def num(v):
    if v is None:
        return 0.0
    s = str(v).replace(",", "").replace("원", "").replace("%", "").strip()
    if s in ("", "-"):
        return 0.0
    return float(s)


def norm_date(v):
    s = str(v).strip()
    m = re.match(r"(\d{4})[-./]?(\d{1,2})[-./]?(\d{1,2})", s)
    if not m:
        raise ValueError(f"날짜 형식을 알 수 없음: {s!r}")
    y, mo, d = m.groups()
    return f"{int(y):04d}-{int(mo):02d}-{int(d):02d}"


def read_rows(path: Path):
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "cp949"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError(f"{path.name}: 인코딩을 알 수 없음")
    return list(csv.reader(text.splitlines()))


def detect(rows):
    """앞 20행에서 머리줄을 찾아 (종류, 머리줄 행번호, 필드->열번호)를 돌려준다."""
    for i, row in enumerate(rows[:20]):
        cells = [c.strip() for c in row]
        for kind, fields in ALIASES.items():
            colmap = {}
            for f, names in fields.items():
                for n in names:
                    if n in cells:
                        colmap[f] = cells.index(n)
                        break
            if all(f in colmap for f in REQUIRED[kind]):
                return kind, i, colmap
    return None, None, None


def _snap_date_from_name(path: Path):
    m = re.search(r"(\d{4}-\d{2}-\d{2})", path.stem)
    return m.group(1) if m else datetime.now().strftime("%Y-%m-%d")


def import_file(con, path: Path, move_done=False):
    path = Path(path)
    rows = read_rows(path)
    kind, hi, cm = detect(rows)
    if not kind:
        return {"file": path.name, "kind": None, "error": "머리줄을 인식하지 못했습니다 (ALIASES 확인)"}
    body = [r for r in rows[hi + 1:] if any(c.strip() for c in r)]
    g = lambda r, f: r[cm[f]].strip() if f in cm and cm[f] < len(r) else ""
    new = 0
    skipped = Counter()
    with con:
        if kind == "trades":
            recs = []
            for idx, r in enumerate(body):
                action = g(r, "action")
                if action not in ACTION_SIGN:
                    skipped[action or "(빈칸)"] += 1
                    continue
                recs.append(dict(
                    date=norm_date(g(r, "date")), time=g(r, "time"), name=g(r, "name"),
                    side=g(r, "side").upper()[:1], action=action, weight=num(g(r, "weight")),
                    qty=num(g(r, "qty")), price=num(g(r, "price")), amount=num(g(r, "amount")),
                    realized=num(g(r, "realized")), _i=idx))
            # 파일은 최신순 → 시간순(같은 시각은 파일 역순)으로 넣어 id 순서 = 체결 순서
            recs.sort(key=lambda x: (x["date"], x["time"], -x["_i"]))
            seen = Counter()
            for x in recs:
                base = "|".join(str(x[k]) for k in ("date", "time", "name", "side", "action", "qty", "price"))
                seen[base] += 1
                uid = hashlib.sha1(f"{base}|{seen[base]}".encode()).hexdigest()[:20]
                cur = con.execute(
                    "INSERT OR IGNORE INTO trades(uid,date,time,name,side,action,weight,qty,price,amount,realized,src)"
                    " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (uid, x["date"], x["time"], x["name"], x["side"], x["action"], x["weight"],
                     x["qty"], x["price"], x["amount"], x["realized"], path.name))
                new += cur.rowcount
        elif kind == "portfolio":
            snap = _snap_date_from_name(path)
            con.execute("DELETE FROM holdings WHERE snap_date=?", (snap,))
            for r in body:
                name = g(r, "name")
                if not name:
                    continue
                side = g(r, "side").upper()[:1]
                con.execute(
                    "INSERT INTO holdings VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (snap, name, side, g(r, "code"), g(r, "sector"), num(g(r, "price")),
                     num(g(r, "avg_price")), num(g(r, "qty")), num(g(r, "nav_pct")),
                     num(g(r, "ret_pct")), num(g(r, "pnl")), num(g(r, "value"))))
                con.execute(
                    "INSERT INTO securities(name,code,sector) VALUES(?,?,?) "
                    "ON CONFLICT(name) DO UPDATE SET code=excluded.code, sector=excluded.sector",
                    (name, g(r, "code"), g(r, "sector")))
                new += 1
        elif kind == "performance":
            for r in body:
                cur = con.execute(
                    "INSERT OR REPLACE INTO performance VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                    (norm_date(g(r, "date")),) + tuple(num(g(r, f)) for f in (
                        "nav", "ret_d", "ret_cum", "kospi_cum", "kospi", "pnl_cum",
                        "long", "short", "gross", "net")))
                new += cur.rowcount
        con.execute(
            "INSERT INTO imports(file,sha1,kind,rows_total,rows_new,at) VALUES(?,?,?,?,?,?)",
            (path.name, hashlib.sha1(path.read_bytes()).hexdigest(), kind, len(body), new,
             datetime.now().isoformat(timespec="seconds")))
    if move_done:
        done = path.parent / "done"
        done.mkdir(exist_ok=True)
        shutil.move(str(path), done / path.name)
    return {"file": path.name, "kind": kind, "rows": len(body), "new": new, "skipped": dict(skipped)}
