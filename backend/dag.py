"""Pure graph validation, critical path and capacity-constrained prediction."""

from dataclasses import dataclass
import heapq


@dataclass(frozen=True)
class Task:
    id: str
    name: str
    duration_ms: int
    dependencies: tuple[str, ...] = ()


@dataclass(frozen=True)
class Window:
    start_ms: int
    end_ms: int


@dataclass(frozen=True)
class Schedule:
    serial_ms: int
    parallel_ms: int
    critical_path: tuple[str, ...]
    critical_path_ms: int
    windows: dict[str, Window]


class GraphError(ValueError):
    def __init__(self, code: str, message: str, cycle: tuple[str, ...] = ()):
        super().__init__(message)
        self.code = code
        self.cycle = cycle


class Dag:
    def __init__(self, tasks: tuple[Task, ...]):
        self.tasks = {task.id: task for task in tasks}
        if not tasks or len(self.tasks) != len(tasks):
            raise GraphError("INVALID_TASKS", "任务不能为空，任务编号必须唯一。")

        self.successors: dict[str, list[str]] = {task.id: [] for task in tasks}
        for task in tasks:
            if len(set(task.dependencies)) != len(task.dependencies):
                raise GraphError("DUPLICATE_DEPENDENCY", f"{task.id} 包含重复的前置任务。")
            for dependency in task.dependencies:
                if dependency not in self.tasks:
                    raise GraphError("UNKNOWN_DEPENDENCY", f"{task.id} 的前置任务 {dependency} 不存在。")
                self.successors[dependency].append(task.id)

        order = self._topological_order()
        self.remaining_ms: dict[str, int] = {}
        paths: dict[str, tuple[str, ...]] = {}
        for task_id in reversed(order):
            children = self.successors[task_id]
            successor = min(children, key=self.priority) if children else None
            self.remaining_ms[task_id] = self.tasks[task_id].duration_ms
            paths[task_id] = (task_id,)
            if successor is not None:
                self.remaining_ms[task_id] += self.remaining_ms[successor]
                paths[task_id] += paths[successor]

        self.critical_path = paths[min(self.tasks, key=self.priority)]

    def _topological_order(self) -> list[str]:
        order: list[str] = []
        completed: set[str] = set()
        visiting: list[str] = []

        def visit(task_id: str) -> None:
            if task_id in visiting:
                cycle = (*visiting[visiting.index(task_id):], task_id)
                raise GraphError("CYCLE", f"存在循环依赖：{' → '.join(cycle)}", cycle)
            if task_id in completed:
                return
            visiting.append(task_id)
            for child in sorted(self.successors[task_id]):
                visit(child)
            visiting.pop()
            completed.add(task_id)
            order.append(task_id)

        for task_id in sorted(self.tasks):
            visit(task_id)
        return list(reversed(order))

    def priority(self, task_id: str) -> tuple[int, str]:
        return -self.remaining_ms[task_id], task_id

    def ready(self, pending: set[str], succeeded: set[str]) -> list[str]:
        return sorted(
            (task_id for task_id in pending if succeeded.issuperset(self.tasks[task_id].dependencies)),
            key=self.priority,
        )

    def descendants(self, task_id: str) -> set[str]:
        downstream: set[str] = set()
        remaining = self.successors[task_id].copy()
        while remaining:
            child = remaining.pop()
            if child not in downstream:
                downstream.add(child)
                remaining.extend(self.successors[child])
        return downstream

    def predict(self, max_workers: int) -> Schedule:
        if max_workers < 1:
            raise ValueError("max_workers must be positive")
        now = 0
        windows: dict[str, Window] = {}
        pending = set(self.tasks)
        succeeded: set[str] = set()
        running: list[tuple[int, str]] = []
        while pending or running:
            for task_id in self.ready(pending, succeeded)[:max_workers - len(running)]:
                end = now + self.tasks[task_id].duration_ms
                windows[task_id] = Window(now, end)
                pending.remove(task_id)
                heapq.heappush(running, (end, task_id))
            now = running[0][0]
            while running and running[0][0] == now:
                _, task_id = heapq.heappop(running)
                succeeded.add(task_id)
        return Schedule(
            serial_ms=sum(task.duration_ms for task in self.tasks.values()),
            parallel_ms=now,
            critical_path=self.critical_path,
            critical_path_ms=self.remaining_ms[self.critical_path[0]],
            windows=windows,
        )
