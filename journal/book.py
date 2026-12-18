"""매매내역을 처음부터 다시 돌려(replay) 날짜별 포트폴리오와 포지션(한 판)을 만든다.

- 롱(L)과 숏(S)은 같은 종목이라도 별개 포지션으로 본다.
- 평균단가는 이동평균(추가 매수/숏증가 시 가중평균, 축소 시 단가 유지). 증권사 파일의 매입가와 일치 확인됨.
- 확정손익은 증권사 파일의 '확정수익(손실)' 값을 그대로 쓴다.
- 한 판(episode) = 수량이 0 → 양수 → 0 이 되는 구간. 성공 = 확정손익 합 > 0.
- 날짜별 평가가는 그날까지의 마지막 체결가로 추정한다(일별 종가 데이터가 없어서). [추정]
"""
from bisect import bisect_right
from collections import defaultdict

from .ingest import ACTION_SIGN

CATEGORIES = {
    "technical": "기술적",
    "event": "이벤트 드리븐",
    "fundamental": "펀더멘탈",
    "custom": "기타(사용자 정의)",
    "": "미분류",
}
RECENT_N = 10          # 최근 구간 크기 [추정, 조정 가능]
WARN_DROP_PP = 15.0    # 최근 승률이 기준보다 이만큼(%p) 낮으면 경고 [추정]
MIN_RECENT = 5


class Book:
    def __init__(self, con):
        self.con = con
        self.reload()

    # ------------------------------------------------------------------ 적재
    def reload(self):
        con = self.con
        self.trades = [dict(r) for r in con.execute(
            "SELECT * FROM trades ORDER BY date, time, id")]
        self.ann = {r["trade_id"]: dict(r) for r in con.execute("SELECT * FROM annotations")}
        self.perf = {r["date"]: dict(r) for r in con.execute("SELECT * FROM performance ORDER BY date")}
        self.sec = {r["name"]: dict(r) for r in con.execute("SELECT * FROM securities")}
        self.memos = {r["date"]: r["memo"] for r in con.execute("SELECT date, memo FROM day_notes")}
        dates = set(self.perf) | {t["date"] for t in self.trades}
        self.dates = sorted(dates)
        # 잔고 스냅샷: 파일 날짜 이하의 마지막 거래일에 대응
        self.snaps = {}
        for (sd,) in con.execute("SELECT DISTINCT snap_date FROM holdings"):
            i = bisect_right(self.dates, sd) - 1
            if i >= 0:
                rows = con.execute("SELECT * FROM holdings WHERE snap_date=?", (sd,)).fetchall()
                self.snaps[self.dates[i]] = {(r["name"], r["side"]): dict(r) for r in rows}
        self._replay()

    def _replay(self):
        pos = {}                     # (name, side) -> dict(qty, cost, opened, ep)
        last_px = {}                 # name -> 마지막 체결가
        last_w = {}                  # (name, side) -> 마지막 목표비중
        self.episodes = []
        self.trade_ep = {}
        self.state = {}              # date -> {key: dict}
        self.px_at = {}              # date -> {name: px}
        self.check_warnings = []
        by_date = defaultdict(list)
        for t in self.trades:
            by_date[t["date"]].append(t)
        for d in self.dates:
            for t in by_date.get(d, []):
                key = (t["name"], t["side"])
                sgn = ACTION_SIGN[t["action"]]
                p = pos.get(key)
                if p is None or p["qty"] <= 1e-9:
                    if sgn < 0:
                        self.check_warnings.append(f"{d} {t['name']}({t['side']}) 보유 없이 {t['action']}")
                        continue
                    ep = dict(id=len(self.episodes), name=t["name"], side=t["side"], open=d,
                              close=None, trades=[], realized=0.0, max_w=0.0, cost_in=0.0)
                    self.episodes.append(ep)
                    p = pos[key] = dict(qty=0.0, cost=0.0, opened=d, ep=ep["id"])
                ep = self.episodes[p["ep"]]
                ep["trades"].append(t["id"])
                self.trade_ep[t["id"]] = ep["id"]
                if sgn > 0:
                    p["cost"] += t["qty"] * t["price"]
                    p["qty"] += t["qty"]
                    ep["cost_in"] += t["qty"] * t["price"]
                else:
                    avg = p["cost"] / p["qty"]
                    p["cost"] -= avg * t["qty"]
                    p["qty"] -= t["qty"]
                    ep["realized"] += t["realized"] or 0.0
                last_px[t["name"]] = t["price"]
                last_w[key] = t["weight"]
                ep["max_w"] = max(ep["max_w"], t["weight"] or 0)
                if p["qty"] <= 1e-9:
                    p["qty"] = 0.0
                    ep["close"] = d
            self.state[d] = {k: dict(qty=v["qty"], avg=v["cost"] / v["qty"], opened=v["opened"],
                                     ep=v["ep"], weight=last_w.get(k))
                             for k, v in pos.items() if v["qty"] > 1e-9}
            self.px_at[d] = dict(last_px)
        # 재구성 검증: 마지막 잔고 스냅샷과 비교
        for d, snap in self.snaps.items():
            st = self.state.get(d, {})
            for k in set(st) | set(snap):
                a = st.get(k, {}).get("qty", 0)
                b = snap.get(k, {}).get("qty", 0)
                if abs(a - b) > 1e-6:
                    self.check_warnings.append(f"{d} {k[0]}({k[1]}) 재구성 {a:g}주 ≠ 잔고파일 {b:g}주")

    # ------------------------------------------------------------------ 각주
    def ep_category(self, ep):
        for tid in ep["trades"]:
            c = self.ann.get(tid, {}).get("category")
            if c:
                return c
        return ""

    def ep_techniques(self, ep):
        out = []
        for tid in ep["trades"]:
            for x in (self.ann.get(tid, {}).get("techniques") or "").split(","):
                x = x.strip()
                if x and x not in out:
                    out.append(x)
        return out

    def is_noted(self, tid):
        a = self.ann.get(tid)
        return bool(a and (a.get("category") or a.get("techniques") or (a.get("thought") or "").strip()))

    def day_counts(self):
        """날짜 -> [매매 건수, 각주 단 건수, 메모 여부]"""
        out = {}
        for t in self.trades:
            c = out.setdefault(t["date"], [0, 0, 0])
            c[0] += 1
            c[1] += self.is_noted(t["id"])
        for d, m in self.memos.items():
            if (m or "").strip():
                out.setdefault(d, [0, 0, 0])[2] = 1
        return out

    def all_techniques(self):
        cnt = defaultdict(int)
        for a in self.ann.values():
            for x in (a.get("techniques") or "").split(","):
                if x.strip():
                    cnt[x.strip()] += 1
        return sorted(cnt, key=lambda k: -cnt[k])

    # ------------------------------------------------------------------ 하루
    def day(self, d):
        if d not in self.state:
            i = bisect_right(self.dates, d) - 1
            if i < 0:
                return None
            d = self.dates[i]
        idx = self.dates.index(d)
        prev = self.state.get(self.dates[idx - 1], {}) if idx > 0 else {}
        st = self.state[d]
        perf = self.perf.get(d)
        nav = perf["nav"] if perf else None
        snap = self.snaps.get(d)
        px = self.px_at[d]
        rows = []
        for (name, side), s in st.items():
            sn = snap.get((name, side)) if snap else None
            mark = sn["price"] if sn else px.get(name)
            value = s["qty"] * mark
            sgn = 1 if side == "L" else -1
            pnl = (mark - s["avg"]) * s["qty"] * sgn
            pq = prev.get((name, side), {}).get("qty", 0)
            change = "신규" if pq == 0 else ("증가" if s["qty"] > pq + 1e-9 else ("감소" if s["qty"] < pq - 1e-9 else ""))
            ep = self.episodes[s["ep"]]
            rows.append(dict(
                name=name, side=side, sector=self.sec.get(name, {}).get("sector", ""),
                code=self.sec.get(name, {}).get("code", ""),
                qty=s["qty"], avg=s["avg"], mark=mark, value=value, pnl=pnl,
                ret=(mark / s["avg"] - 1) * 100 * sgn if s["avg"] else 0,
                nav_pct=(sn["nav_pct"] if sn else (value / nav * 100 if nav else None)),
                weight=s["weight"], opened=s["opened"], change=change,
                realized=ep["realized"], category=self.ep_category(ep),
                techniques=self.ep_techniques(ep), actual=bool(sn)))
        closed = [dict(name=k[0], side=k[1]) for k in prev if k not in st]
        trades = [self.trade_view(t) for t in self.trades if t["date"] == d]
        return dict(date=d, perf=perf, holdings=rows, closed=closed, trades=trades,
                    memo=self.memos.get(d, ""), actual=bool(snap),
                    prev=self.dates[idx - 1] if idx > 0 else None,
                    next=self.dates[idx + 1] if idx + 1 < len(self.dates) else None)

    def trade_view(self, t):
        a = self.ann.get(t["id"], {})
        ep = self.episodes[self.trade_ep[t["id"]]] if t["id"] in self.trade_ep else None
        return dict(t, category=a.get("category", ""), techniques=a.get("techniques", ""),
                    thought=a.get("thought", ""), ep=ep["id"] if ep else None,
                    ep_open=ep["open"] if ep else None)

    def stock(self, name):
        trades = [self.trade_view(t) for t in self.trades if t["name"] == name]
        eps = [self.ep_view(e) for e in self.episodes if e["name"] == name]
        return dict(name=name, sector=self.sec.get(name, {}).get("sector", ""), trades=trades, episodes=eps)

    def ep_view(self, e):
        return dict(id=e["id"], name=e["name"], side=e["side"], open=e["open"], close=e["close"],
                    realized=e["realized"], n=len(e["trades"]), max_w=e["max_w"],
                    category=self.ep_category(e), techniques=self.ep_techniques(e),
                    ret=(e["realized"] / e["cost_in"] * 100) if e["cost_in"] else 0)

    # ------------------------------------------------------------------ 통계
    @staticmethod
    def _metrics(eps):
        n = len(eps)
        if not n:
            return dict(n=0)
        wins = [e for e in eps if e["realized"] > 0]
        losses = [e for e in eps if e["realized"] <= 0]
        aw = sum(e["realized"] for e in wins) / len(wins) if wins else 0
        al = sum(e["realized"] for e in losses) / len(losses) if losses else 0
        hit = len(wins) / n * 100
        recent = eps[-RECENT_N:]
        base = eps[:-RECENT_N]
        rh = sum(e["realized"] > 0 for e in recent) / len(recent) * 100
        bh = (sum(e["realized"] > 0 for e in base) / len(base) * 100) if base else None
        streak = 0
        for e in reversed(eps):
            if e["realized"] > 0:
                break
            streak += 1
        warn = []
        if bh is not None and len(recent) >= MIN_RECENT and bh - rh >= WARN_DROP_PP:
            warn.append(f"최근 {len(recent)}판 승률 {rh:.0f}% (이전 {bh:.0f}%)")
        exp_recent = sum(e["realized"] for e in recent) / len(recent)
        if base and exp_recent < 0 < sum(e["realized"] for e in base) / len(base):
            warn.append("최근 기대값 마이너스 전환")
        if streak >= 4:
            warn.append(f"{streak}연패")
        return dict(n=n, wins=len(wins), hit=hit, total=sum(e["realized"] for e in eps),
                    avg=sum(e["realized"] for e in eps) / n, avg_win=aw, avg_loss=al,
                    payoff=(aw / -al) if al < 0 else None,
                    recent_n=len(recent), recent_hit=rh, base_hit=bh, streak=streak, warn=warn)

    def stats(self):
        closed = sorted([e for e in self.episodes if e["close"]], key=lambda e: (e["close"], e["id"]))
        groups = {
            "전체": closed,
            "롱": [e for e in closed if e["side"] == "L"],
            "숏": [e for e in closed if e["side"] == "S"],
        }
        by_cat = {}
        for e in closed:
            by_cat.setdefault(self.ep_category(e), []).append(e)
        by_tech = {}
        for e in closed:
            for x in self.ep_techniques(e) or ["(기술명 없음)"]:
                by_tech.setdefault(x, []).append(e)
        rolling = []
        for i in range(len(closed)):
            w = closed[max(0, i - RECENT_N + 1): i + 1]
            rolling.append(dict(date=closed[i]["close"],
                                hit=sum(e["realized"] > 0 for e in w) / len(w) * 100))
        recent = [self.ep_view(e) for e in closed[-30:]][::-1]
        return dict(
            recent_n=RECENT_N,
            groups=[dict(label=k, **self._metrics(v)) for k, v in groups.items()],
            by_category=[dict(key=k, label=CATEGORIES.get(k, k), **self._metrics(v))
                         for k, v in sorted(by_cat.items(), key=lambda kv: -len(kv[1]))],
            by_technique=[dict(label=k, **self._metrics(v))
                          for k, v in sorted(by_tech.items(), key=lambda kv: -len(kv[1]))],
            rolling=rolling, recent=recent,
            open_count=sum(1 for e in self.episodes if not e["close"]))
