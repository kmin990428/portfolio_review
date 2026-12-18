"""가짜 데이터로 가져오기·재구성·통계를 검증한다 (실제 매매 파일 사용 금지)."""
import tempfile, unittest
from pathlib import Path

from journal.book import Book
from journal.db import connect
from journal.ingest import import_file

TRADES = '''﻿"매매일자","시간","종목명","Position","매매내역","비중","수량","체결가","금액","확정수익(손실)"
"2026-01-03","10:00:00","가상전자","L","전량매도","0.00","5","120","600","150"
"2026-01-03","09:00:00","가상화학","S","숏축소","0.50","5","90","450","50"
"2026-01-02","10:00:00","가상전자","L","일부매도","0.50","5","110","550","50"
"2026-01-02","09:00:00","가상화학","S","신규숏","1.00","10","100","1000","0"
"2026-01-01","09:00:00","가상전자","L","신규편입","1.00","10","100","1000","0"
'''
PORT = '''﻿"No.","Position","분류","종목코드","종목명","현재가","매입가","보유수량","NAV %","수익률","평가손익","보유금액"
"1","S","화학","000001","가상화학","95","100","5","0.5","5.0","25","475"
'''


class BookTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "t.csv").write_text(TRADES, encoding="utf-8")
        (self.tmp / "portfolio-2026-01-03.csv").write_text(PORT, encoding="utf-8")
        self.con = connect(self.tmp / "j.db")
        self.r1 = import_file(self.con, self.tmp / "t.csv")
        import_file(self.con, self.tmp / "portfolio-2026-01-03.csv")

    def test_dedup(self):
        self.assertEqual(self.r1["new"], 5)
        self.assertEqual(import_file(self.con, self.tmp / "t.csv")["new"], 0)

    def test_replay(self):
        b = Book(self.con)
        self.assertEqual(b.check_warnings, [])          # 잔고 파일과 수량 일치
        self.assertEqual(set(b.state["2026-01-03"]), {("가상화학", "S")})
        self.assertAlmostEqual(b.state["2026-01-02"][("가상전자", "L")]["avg"], 100)
        e = b.episodes[0]
        self.assertEqual((e["open"], e["close"], e["realized"]), ("2026-01-01", "2026-01-03", 200))

    def test_stats(self):
        s = Book(self.con).stats()
        self.assertEqual(s["groups"][0]["n"], 1)        # 마감 1판(가상전자)
        self.assertEqual(s["groups"][0]["hit"], 100)
        self.assertEqual(s["open_count"], 1)


if __name__ == "__main__":
    unittest.main()
