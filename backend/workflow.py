"""Application service: workflow configuration and asynchronous batch execution."""

import asyncio
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import logging
from math import ceil
from time import perf_counter
from typing import Literal
from uuid import uuid4

from .dag import Dag, GraphError, Schedule, Task
from .storage import RiskResult, TradeRepository

DEFAULT_TASKS = (
    Task("T1", "行情数据同步", 800),
    Task("T2", "交易流水清洗", 1200, ("T1",)),
    Task("T3", "账户持仓核算", 1500, ("T1",)),
    Task("T4", "高风险交易规则扫描", 0, ("T2", "T3")),
    Task("T5", "资金流动性评估", 1000, ("T3",)),
    Task("T6", "日终风控报表归档", 600, ("T4", "T5")),
)
DEFAULT_WORKERS = 2
RETENTION = 20
SIMULATED_OUTPUTS = {
    "T1": "收盘行情基准已同步",
    "T2": "格式校验与流水去重已完成",
    "T3": "账户资产与持仓分布已核算",
    "T5": "资金敞口与流动性评估已完成",
}
NodeStatus = Literal["PENDING", "RUNNING", "SUCCESS", "FAILED", "SKIPPED"]
RunStatus = Literal["RUNNING", "SUCCESS", "FAILED"]
FailureKind = Literal["SIMULATED", "EXECUTION"]
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class TaskEdit:
    id: str
    duration_ms: int | None
    dependencies: tuple[str, ...]


@dataclass
class TaskRun:
    status: NodeStatus = "PENDING"
    start_ms: int | None = None
    end_ms: int | None = None
    elapsed_ms: int | None = None
    skipped_at_ms: int | None = None
    failure_kind: FailureKind | None = None
    reason: str | None = None
    output: str | None = None


@dataclass
class Batch:
    id: str
    started_at: str
    tasks: tuple[Task, ...]
    max_workers: int
    fail_task_id: str | None
    plan: Schedule
    nodes: dict[str, TaskRun]
    status: RunStatus = "RUNNING"
    elapsed_ms: int = 0
    risk_result: RiskResult | None = None
    started_clock: float = field(default_factory=perf_counter)

    def offset(self) -> int:
        return round((perf_counter() - self.started_clock) * 1_000)

    def snapshot(self) -> dict:
        payload = asdict(self)
        del payload["started_clock"]
        if self.status == "RUNNING":
            payload["elapsed_ms"] = self.offset()
        return payload


class RunInProgress(RuntimeError):
    def __init__(self, run_id: str):
        self.run_id = run_id


class SimulatedFailure(Exception):
    pass


class Workflow:
    def __init__(self, repository: TradeRepository, trade_count: int):
        self.repository = repository
        self.trade_count = trade_count
        self.defaults = tuple(
            Task(task.id, task.name, 100 + ceil(trade_count / 10), task.dependencies)
            if task.id == "T4" else task for task in DEFAULT_TASKS
        )
        self.runs: dict[str, Batch] = {}
        self.active_id: str | None = None
        self._runner: asyncio.Task[None] | None = None

    def resolve(self, edits: tuple[TaskEdit, ...]) -> Dag:
        by_id = {edit.id: edit for edit in edits}
        if set(by_id) != {task.id for task in self.defaults} or len(edits) != len(by_id):
            raise GraphError("INVALID_TASKS", "请提供 T1 至 T6 各一次。")
        tasks = []
        for default in self.defaults:
            edit = by_id[default.id]
            if default.id == "T4" and edit.duration_ms is not None:
                raise GraphError("DYNAMIC_DURATION", "T4 的预计耗时由流水数量计算。")
            if default.id != "T4" and edit.duration_ms is None:
                raise GraphError("INVALID_DURATION", f"请输入 {default.id} 的预计耗时。")
            duration = default.duration_ms if edit.duration_ms is None else edit.duration_ms
            tasks.append(Task(default.id, default.name, duration, edit.dependencies))
        return Dag(tuple(tasks))

    def start(self, edits: tuple[TaskEdit, ...], workers: int, fail_task_id: str | None) -> Batch:
        dag = self.resolve(edits)
        if fail_task_id is not None and fail_task_id not in dag.tasks:
            raise GraphError("UNKNOWN_FAILURE_TASK", "请选择有效的模拟失败节点。")
        if self.active_id is not None:
            raise RunInProgress(self.active_id)
        batch = Batch(
            id=uuid4().hex,
            started_at=datetime.now(timezone.utc).isoformat(),
            tasks=tuple(dag.tasks.values()),
            max_workers=workers,
            fail_task_id=fail_task_id,
            plan=dag.predict(workers),
            nodes={task_id: TaskRun() for task_id in dag.tasks},
        )
        if len(self.runs) >= RETENTION:
            del self.runs[next(iter(self.runs))]
        self.runs[batch.id] = batch
        self.active_id = batch.id
        self._runner = asyncio.create_task(self._execute(dag, batch))
        return batch

    async def close(self) -> None:
        if self._runner is not None and not self._runner.done():
            self._runner.cancel()
            await asyncio.gather(self._runner, return_exceptions=True)

    async def _execute(self, dag: Dag, batch: Batch) -> None:
        pending = set(dag.tasks)
        succeeded: set[str] = set()
        running: dict[asyncio.Task, str] = {}
        try:
            while pending or running:
                for task_id in dag.ready(pending, succeeded)[:batch.max_workers - len(running)]:
                    pending.remove(task_id)
                    state = batch.nodes[task_id]
                    state.status = "RUNNING"
                    state.start_ms = batch.offset()
                    worker = asyncio.create_task(self._run_task(dag.tasks[task_id], batch))
                    running[worker] = task_id

                done, _ = await asyncio.wait(running, return_when=asyncio.FIRST_COMPLETED)
                for worker in sorted(done, key=running.__getitem__):
                    task_id = running.pop(worker)
                    if self._finish_node(batch, task_id, worker):
                        succeeded.add(task_id)
                        continue
                    failed = batch.nodes[task_id]
                    failure_label = "模拟失败" if failed.failure_kind == "SIMULATED" else "执行异常"
                    for child in sorted(dag.descendants(task_id) & pending):
                        pending.remove(child)
                        skipped = batch.nodes[child]
                        skipped.status = "SKIPPED"
                        skipped.skipped_at_ms = failed.end_ms
                        skipped.reason = f"上游任务 {task_id} {failure_label}"
            batch.status = "SUCCESS" if len(succeeded) == len(dag.tasks) else "FAILED"
            batch.elapsed_ms = batch.offset()
        finally:
            for worker in running:
                worker.cancel()
            self.active_id = None

    async def _run_task(self, task: Task, batch: Batch) -> tuple[str, RiskResult | None, int]:
        if task.id != "T4":
            await asyncio.sleep(task.duration_ms / 1_000)
        if task.id == batch.fail_task_id:
            raise SimulatedFailure(f"{task.id} 已触发模拟失败")
        if task.id == "T4":
            result = await asyncio.to_thread(self.repository.scan_high_risk)
            return f"命中 {result.matched_count} 笔高风险交易", result, batch.offset()
        if task.id == "T6":
            # In the default graph T6 starts only after T4 and T5 succeed.
            # Edited dependencies may allow it to archive a partial summary.
            risk = batch.risk_result
            risk_summary = f"扫描命中 {risk.matched_count} 笔" if risk else "本批次尚无扫描结果"
            liquidity_summary = batch.nodes["T5"].output or "本批次尚无流动性结果"
            return f"归档摘要 · {risk_summary} · {liquidity_summary}", None, batch.offset()
        return SIMULATED_OUTPUTS[task.id], None, batch.offset()

    @staticmethod
    def _finish_node(batch: Batch, task_id: str, worker: asyncio.Task) -> bool:
        state = batch.nodes[task_id]
        try:
            output, risk, finished_at = worker.result()
        except SimulatedFailure as error:
            state.failure_kind = "SIMULATED"
            state.reason = str(error)
        except Exception:
            logger.exception("Task %s failed in batch %s", task_id, batch.id)
            state.failure_kind = "EXECUTION"
            state.reason = f"{task_id} 执行异常，请查看服务日志。"
        else:
            state.status = "SUCCESS"
            state.output = output
            if risk is not None:
                batch.risk_result = risk
            state.end_ms = finished_at
            state.elapsed_ms = finished_at - (state.start_ms or 0)
            return True
        state.status = "FAILED"
        state.end_ms = batch.offset()
        state.elapsed_ms = state.end_ms - (state.start_ms or 0)
        return False
