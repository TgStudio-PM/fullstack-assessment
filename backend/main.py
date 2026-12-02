"""HTTP boundary and the single-service review entry point."""

import asyncio
from contextlib import asynccontextmanager
from dataclasses import asdict
import os
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .dag import GraphError
from .storage import TradeRepository
from .workflow import DEFAULT_WORKERS, RunInProgress, TaskEdit, Workflow

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATABASE = ROOT / "backend" / "data" / "finbatch.sqlite3"


class TaskInput(BaseModel):
    id: str
    dependencies: list[str] = Field(max_length=6)
    duration_ms: int | None = Field(ge=1, le=30_000, strict=True)


class PlanInput(BaseModel):
    tasks: Annotated[list[TaskInput], Field(min_length=6, max_length=6)]
    max_workers: int = Field(ge=1, le=6, strict=True)

    def edits(self) -> tuple[TaskEdit, ...]:
        return tuple(TaskEdit(task.id, task.duration_ms, tuple(task.dependencies)) for task in self.tasks)


class RunInput(PlanInput):
    fail_task_id: str | None = None


def create_app(database: Path | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        path = database if database is not None else Path(os.getenv("FINBATCH_DB_PATH", str(DEFAULT_DATABASE)))
        repository = TradeRepository(path)
        trade_count = await asyncio.to_thread(repository.initialize)
        workflow = Workflow(repository, trade_count)
        application.state.workflow = workflow
        try:
            yield
        finally:
            await workflow.close()

    application = FastAPI(title="FinBatch Workbench", lifespan=lifespan)

    @application.exception_handler(GraphError)
    async def graph_error(_request: Request, error: GraphError):
        return JSONResponse(
            status_code=422,
            content={"detail": {"code": error.code, "message": str(error), "cycle": list(error.cycle)}},
        )

    @application.get("/api/workflow")
    async def get_workflow(request: Request):
        workflow: Workflow = request.app.state.workflow
        return {
            "tasks": [asdict(task) for task in workflow.defaults],
            "trade_count": workflow.trade_count,
            "max_workers": DEFAULT_WORKERS,
        }

    @application.post("/api/dry-run")
    async def dry_run(payload: PlanInput, request: Request):
        workflow: Workflow = request.app.state.workflow
        return asdict(workflow.resolve(payload.edits()).predict(payload.max_workers))

    @application.post("/api/runs", status_code=202)
    async def start_run(payload: RunInput, request: Request):
        workflow: Workflow = request.app.state.workflow
        try:
            batch = workflow.start(payload.edits(), payload.max_workers, payload.fail_task_id)
        except RunInProgress as error:
            raise HTTPException(409, detail={
                "message": "已有批次正在执行，请等待本批次结束。", "run_id": error.run_id,
            }) from error
        return batch.snapshot()

    @application.get("/api/runs/{run_id}")
    async def get_run(run_id: str, request: Request):
        workflow: Workflow = request.app.state.workflow
        batch = workflow.runs.get(run_id)
        if batch is None:
            raise HTTPException(404, detail={"message": "批次不存在或已过期。"})
        return batch.snapshot()

    dist = ROOT / "frontend" / "dist"
    if (dist / "index.html").is_file():
        application.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @application.get("/", include_in_schema=False)
        async def index():
            return FileResponse(dist / "index.html")

    return application


app = create_app()
