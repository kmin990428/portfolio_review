"""SQLite 저장소. 파일 하나(data/journal.db)에 모든 데이터를 둔다."""
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "journal.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS trades (
  id       INTEGER PRIMARY KEY,
  uid      TEXT UNIQUE NOT NULL,
  date     TEXT NOT NULL,
  time     TEXT NOT NULL DEFAULT '',
  name     TEXT NOT NULL,
  side     TEXT NOT NULL CHECK (side IN ('L','S')),
  action   TEXT NOT NULL,          -- 신규편입/추가매수/일부매도/전량매도/신규숏/숏증가/숏축소/숏커버
  weight   REAL,                   -- 매매 후 목표 비중 (NAV %)
  qty      REAL NOT NULL,
  price    REAL NOT NULL,
  amount   REAL,
  realized REAL DEFAULT 0,         -- 확정수익(손실)
  src      TEXT
);
CREATE INDEX IF NOT EXISTS ix_trades_date ON trades(date, time, id);
CREATE INDEX IF NOT EXISTS ix_trades_key  ON trades(name, side);

-- 각주: 매매내역과 분리 저장 (다시 가져오기해도 지워지지 않음)
CREATE TABLE IF NOT EXISTS annotations (
  trade_id   INTEGER PRIMARY KEY REFERENCES trades(id),
  category   TEXT DEFAULT '',      -- technical | event | fundamental | custom | ''
  techniques TEXT DEFAULT '',      -- 기술명, 쉼표 구분
  thought    TEXT DEFAULT '',      -- 어떤 생각으로 했는지
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS day_notes (
  date TEXT PRIMARY KEY, memo TEXT DEFAULT '', updated_at TEXT
);

CREATE TABLE IF NOT EXISTS holdings (
  snap_date TEXT NOT NULL, name TEXT NOT NULL, side TEXT NOT NULL,
  code TEXT, sector TEXT, price REAL, avg_price REAL, qty REAL,
  nav_pct REAL, ret_pct REAL, pnl REAL, value REAL,
  PRIMARY KEY (snap_date, name, side)
);

CREATE TABLE IF NOT EXISTS performance (
  date TEXT PRIMARY KEY, nav REAL, ret_d REAL, ret_cum REAL,
  kospi_cum REAL, kospi REAL, pnl_cum REAL,
  long REAL, short REAL, gross REAL, net REAL
);

CREATE TABLE IF NOT EXISTS securities (
  name TEXT PRIMARY KEY, code TEXT, sector TEXT
);

CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY, file TEXT, sha1 TEXT, kind TEXT,
  rows_total INTEGER, rows_new INTEGER, at TEXT
);
"""


def connect(path: Path = DB_PATH) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.executescript(SCHEMA)
    return con
