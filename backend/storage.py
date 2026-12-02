"""SQLite repository for the synthetic trading data and T4 risk rule."""

from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from random import Random
import sqlite3

RISK_THRESHOLD_CENTS = 5_000_000
TRADE_COUNT = 2_000
TRADE_TYPES = ("买入", "卖出", "转账")


@dataclass(frozen=True)
class Trade:
    trade_id: str
    account_id: str
    trade_type: str
    amount_cents: int
    risk_level: str


@dataclass(frozen=True)
class RiskResult:
    scanned_count: int
    matched_count: int
    matched_amount_cents: int
    threshold_cents: int
    samples: list[Trade]


class TradeRepository:
    def __init__(self, path: Path):
        self.path = path

    def initialize(self) -> int:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as connection, connection:
            connection.execute("""
                CREATE TABLE IF NOT EXISTS trades (
                    trade_id TEXT PRIMARY KEY,
                    account_id TEXT NOT NULL,
                    trade_type TEXT NOT NULL,
                    amount_cents INTEGER NOT NULL,
                    risk_level TEXT NOT NULL
                )
            """)
            count = connection.execute("SELECT COUNT(*) FROM trades").fetchone()[0]
            if count:
                return count

            random = Random(421)
            risks = random.choices(("LOW", "MEDIUM", "HIGH"), weights=(65, 25, 10), k=160)
            rows = []
            for number in range(1, TRADE_COUNT + 1):
                account = random.randrange(len(risks))
                rows.append((
                    f"TX{number:05d}", f"A{account + 1:04d}", random.choice(TRADE_TYPES),
                    random.randrange(12_500, 15_000_001), risks[account],
                ))
            connection.executemany("INSERT INTO trades VALUES (?, ?, ?, ?, ?)", rows)
            return len(rows)

    def scan_high_risk(self) -> RiskResult:
        with closing(sqlite3.connect(self.path)) as connection, connection:
            connection.execute("BEGIN")
            scanned = connection.execute("SELECT COUNT(*) FROM trades").fetchone()[0]
            matched, amount = connection.execute("""
                SELECT COUNT(*), COALESCE(SUM(amount_cents), 0)
                FROM trades WHERE risk_level = 'HIGH' AND amount_cents >= ?
            """, (RISK_THRESHOLD_CENTS,)).fetchone()
            rows = connection.execute("""
                SELECT trade_id, account_id, trade_type, amount_cents, risk_level
                FROM trades WHERE risk_level = 'HIGH' AND amount_cents >= ?
                ORDER BY amount_cents DESC, trade_id LIMIT 10
            """, (RISK_THRESHOLD_CENTS,)).fetchall()
        return RiskResult(scanned, matched, amount, RISK_THRESHOLD_CENTS, [Trade(*row) for row in rows])
