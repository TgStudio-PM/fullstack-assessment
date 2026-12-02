from contextlib import closing
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.dag import Dag, GraphError, Task, Window
from backend.main import create_app
from backend.storage import RISK_THRESHOLD_CENTS, TradeRepository


class DagTests(unittest.TestCase):
    def test_resource_wait_and_equal_finish_times(self):
        tasks = (
            Task("T1", "short root", 2),
            Task("T2", "long root", 5),
            Task("T3", "medium root", 3),
            Task("T4", "join", 1, ("T1", "T2", "T3")),
        )
        dag = Dag(tasks)
        self.assertEqual(dag.predict(1).parallel_ms, 11)
        plan = dag.predict(2)
        self.assertEqual(plan.critical_path, ("T2", "T4"))
        self.assertEqual(plan.critical_path_ms, 6)
        self.assertEqual(plan.parallel_ms, 6)
        self.assertEqual(plan.windows["T1"], Window(3, 5))
        self.assertEqual(plan.windows["T4"], Window(5, 6))

    def test_dependencies_have_distinct_errors(self):
        for dependencies, code in [
            (("T1",), "CYCLE"),
            (("unknown",), "UNKNOWN_DEPENDENCY"),
            (("T2", "T2"), "DUPLICATE_DEPENDENCY"),
        ]:
            with self.subTest(dependencies=dependencies):
                with self.assertRaises(GraphError) as error:
                    Dag((Task("T1", "first", 4, dependencies), Task("T2", "second", 2)))
                self.assertEqual(error.exception.code, code)

    def test_critical_path_ties_are_deterministic(self):
        dag = Dag((Task("T2", "second", 10), Task("T1", "first", 10)))
        self.assertEqual(dag.critical_path, ("T1",))
        self.assertEqual(dag.predict(1).windows["T1"], Window(0, 10))


class StorageTests(unittest.TestCase):
    def test_seed_is_idempotent_and_risk_level_is_per_account(self):
        with TemporaryDirectory() as directory:
            repository = TradeRepository(Path(directory) / "test.sqlite3")
            self.assertEqual(repository.initialize(), 2_000)
            first_result = repository.scan_high_risk()
            self.assertEqual(repository.initialize(), 2_000)
            self.assertEqual(repository.scan_high_risk(), first_result)
            with closing(sqlite3.connect(repository.path)) as connection:
                mixed_accounts = connection.execute("""
                    SELECT account_id FROM trades GROUP BY account_id
                    HAVING COUNT(DISTINCT risk_level) > 1
                """).fetchall()
            self.assertEqual(mixed_accounts, [])

    def test_threshold_order_sample_limit_and_empty_result(self):
        with TemporaryDirectory() as directory:
            repository = TradeRepository(Path(directory) / "test.sqlite3")
            repository.initialize()
            limit = RISK_THRESHOLD_CENTS
            qualified = [(f"TX{i:02}", "A1", "买入", limit + i, "HIGH") for i in range(12)]
            with closing(sqlite3.connect(repository.path)) as connection, connection:
                connection.execute("DELETE FROM trades")
                connection.executemany("INSERT INTO trades VALUES (?, ?, ?, ?, ?)", [
                    *qualified,
                    ("BELOW", "A1", "买入", limit - 1, "HIGH"),
                    ("LOW", "A2", "卖出", limit * 2, "LOW"),
                    ("MEDIUM", "A3", "转账", limit * 2, "MEDIUM"),
                ])
            result = repository.scan_high_risk()
            self.assertEqual(result.scanned_count, 15)
            self.assertEqual(result.matched_count, 12)
            self.assertEqual(result.matched_amount_cents, 12 * limit + sum(range(12)))
            self.assertEqual([trade.trade_id for trade in result.samples], [f"TX{i:02}" for i in range(11, 1, -1)])
            with closing(sqlite3.connect(repository.path)) as connection, connection:
                connection.execute("DELETE FROM trades WHERE trade_id LIKE 'TX%'")
            result = repository.scan_high_risk()
            self.assertEqual((result.matched_count, result.matched_amount_cents, result.samples), (0, 0, []))


class ApiTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.client = self.enterContext(TestClient(create_app(Path(directory.name) / "test.sqlite3")))
        self.defaults = self.client.get("/api/workflow").json()

    def payload(self, workers=2, quick=False):
        return {
            "max_workers": workers,
            "tasks": [
                {"id": task["id"], "dependencies": task["dependencies"],
                 "duration_ms": None if task["id"] == "T4" else 70 if quick else task["duration_ms"]}
                for task in self.defaults["tasks"]
            ],
        }

    def finish(self, run_id):
        deadline = monotonic() + 5
        while monotonic() < deadline:
            state = self.client.get(f"/api/runs/{run_id}").json()
            if state["status"] != "RUNNING":
                return state
            sleep(0.015)
        self.fail("Batch did not reach a terminal state")

    def start(self, payload):
        response = self.client.post("/api/runs", json=payload)
        self.assertEqual(response.status_code, 202)
        return response.json()["id"]

    def test_default_dry_run_and_worker_limit(self):
        self.assertEqual(self.defaults["trade_count"], 2_000)
        serial = self.client.post("/api/dry-run", json=self.payload(1)).json()
        parallel = self.client.post("/api/dry-run", json=self.payload(2)).json()
        self.assertEqual(serial["parallel_ms"], serial["serial_ms"])
        self.assertEqual(parallel["serial_ms"], 5_400)
        self.assertEqual(parallel["parallel_ms"], 3_900)
        self.assertEqual(parallel["critical_path"], ["T1", "T3", "T5", "T6"])
        self.assertEqual(parallel["windows"]["T4"], {"start_ms": 2_300, "end_ms": 2_600})

    def test_cycle_rejected_before_prediction_or_run(self):
        payload = self.payload()
        payload["tasks"][0]["dependencies"] = ["T6"]
        for route in ("/api/dry-run", "/api/runs"):
            response = self.client.post(route, json=payload)
            self.assertEqual(response.status_code, 422)
            error = response.json()["detail"]
            self.assertEqual(error["code"], "CYCLE")
            self.assertEqual(error["cycle"][0], error["cycle"][-1])
            self.assertIn("T6", error["cycle"])

    def test_invalid_workers_dynamic_override_and_missing_run(self):
        self.assertEqual(self.client.get("/api/runs/unknown").status_code, 404)
        self.assertEqual(self.client.post("/api/dry-run", json=self.payload(0)).status_code, 422)
        payload = self.payload()
        payload["tasks"][3]["duration_ms"] = 5
        response = self.client.post("/api/dry-run", json=payload)
        self.assertEqual(response.json()["detail"]["code"], "DYNAMIC_DURATION")

    def test_success_uses_real_t4_result_and_caps_modified_graph(self):
        payload = self.payload(2, quick=True)
        for task in payload["tasks"][:3]:
            task["dependencies"] = []
        run_id = self.start(payload)
        busy = self.client.post("/api/runs", json=payload)
        self.assertEqual(busy.status_code, 409)
        self.assertEqual(busy.json()["detail"]["run_id"], run_id)
        state = self.finish(run_id)
        self.assertEqual(state["status"], "SUCCESS")
        self.assertEqual(state["risk_result"]["scanned_count"], 2_000)
        self.assertGreater(state["risk_result"]["matched_count"], 10)
        self.assertIn("归档摘要", state["nodes"]["T6"]["output"])
        nodes = state["nodes"]
        for task in payload["tasks"]:
            node = nodes[task["id"]]
            self.assertEqual(node["status"], "SUCCESS")
            self.assertGreaterEqual(node["end_ms"], node["start_ms"])
            for dependency in task["dependencies"]:
                self.assertGreaterEqual(node["start_ms"], nodes[dependency]["end_ms"])
        for intervals in (nodes, state["plan"]["windows"]):
            for time in {node["start_ms"] for node in intervals.values()}:
                in_flight = sum(node["start_ms"] <= time < node["end_ms"] for node in intervals.values())
                self.assertLessEqual(in_flight, 2)
        self.assertGreaterEqual(nodes["T1"]["start_ms"], min(nodes["T2"]["end_ms"], nodes["T3"]["end_ms"]))

    def test_t3_failure_skips_only_descendants(self):
        run_id = self.start({**self.payload(2, quick=True), "fail_task_id": "T3"})
        state = self.finish(run_id)
        self.assertEqual(state["status"], "FAILED")
        self.assertIsNone(state["risk_result"])
        self.assertEqual(state["nodes"]["T3"]["failure_kind"], "SIMULATED")
        self.assertEqual({key: node["status"] for key, node in state["nodes"].items()}, {
            "T1": "SUCCESS", "T2": "SUCCESS", "T3": "FAILED",
            "T4": "SKIPPED", "T5": "SKIPPED", "T6": "SKIPPED",
        })
        for task_id in ("T4", "T5", "T6"):
            node = state["nodes"][task_id]
            self.assertIsNone(node["start_ms"])
            self.assertIsNone(node["end_ms"])
            self.assertIsNotNone(node["skipped_at_ms"])
            self.assertEqual(node["reason"], "上游任务 T3 模拟失败")

    def test_t5_failure_keeps_t4_result_and_does_not_finish_run_early(self):
        payload = self.payload(2, quick=True)
        payload["tasks"][1]["duration_ms"] = 220
        run_id = self.start({**payload, "fail_task_id": "T5"})
        state = self.finish(run_id)
        self.assertEqual(state["status"], "FAILED")
        self.assertEqual(state["nodes"]["T4"]["status"], "SUCCESS")
        self.assertEqual(state["nodes"]["T6"]["status"], "SKIPPED")
        self.assertLess(state["nodes"]["T5"]["end_ms"], state["nodes"]["T4"]["end_ms"])
        self.assertIsNotNone(state["risk_result"])

    def test_actual_scan_error_is_reported_separately_from_simulated_failure(self):
        with patch.object(TradeRepository, "scan_high_risk", side_effect=sqlite3.OperationalError("database unavailable")):
            with self.assertLogs("backend.workflow", level="ERROR"):
                state = self.finish(self.start(self.payload(2, quick=True)))

        self.assertEqual(state["status"], "FAILED")
        self.assertIsNone(state["fail_task_id"])
        self.assertEqual(state["nodes"]["T4"]["failure_kind"], "EXECUTION")
        self.assertEqual(state["nodes"]["T5"]["status"], "SUCCESS")
        self.assertEqual(state["nodes"]["T6"]["status"], "SKIPPED")
        self.assertEqual(state["nodes"]["T6"]["reason"], "上游任务 T4 执行异常")


if __name__ == "__main__":
    unittest.main()
