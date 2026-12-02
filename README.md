# FinBatch Workbench

金融日终风控调度工作台。可编辑六项任务的依赖与预计耗时，评估串行和并行排期，以异步批次执行，并查看模拟故障熔断及 SQLite 风控扫描结果。

## 本地启动

需要 Python 3.12 或 3.13、Node.js 20.19+（20.x）或 22.12+。在仓库根目录执行 `python review.py`（macOS / Linux 用 `python3 review.py`），脚本会并行准备前后端，再启动一个本地服务。打开 [工作台](http://127.0.0.1:8000/) 或 [API 文档](http://127.0.0.1:8000/docs)。首次启动会自动创建 SQLite 并生成 2,000 条模拟流水。端口已占用时可加 `--port 8001` 并打开对应地址。

### 手动启动

**Windows PowerShell**

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd ci --prefix frontend
npm.cmd run build --prefix frontend
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

**macOS / Linux**

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm ci --prefix frontend
npm run build --prefix frontend
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

下一次启动可直接运行最后一条命令。开发前端可另开终端运行 `npm run dev --prefix frontend` 并使用 Vite 输出的地址，开发代理转发到 8000 端口。

## 三条评审路径

| 场景 | 操作 | 预期 |
| --- | --- | --- |
| 预演与成功执行 | 保持默认并发 2，点「调度评估」，切到「甘特」，点「启动执行」 | 串行 5,400 ms、并行 3,900 ms，理论关键路径 T1 → T3 → T5 → T6。六项任务成功，显示预估／实测时间窗和 T4 结果 |
| 失败熔断 | 「模拟失败」选择 T3，点「启动执行」，切到「拓扑」 | T1、T2 成功，T3 失败，T4、T5、T6 跳过。点击跳过节点可查看原因 |
| 环路修正 | 在「任务配置」将 T6 设为 T1 的前置任务，应用并评估，再恢复默认并重评 | 界面提示环路并禁用启动，恢复合法配置后可再次执行 |

并发上限支持 1–6。将并发设为 1 后评估，预计完工时间为 5,400 ms。模拟失败仅对下一次成功启动的批次生效，随后自动关闭。顶部图标按钮可切换主题，主题和拓扑／甘特视图在刷新后保留。T4 的演示规则是高风险账户且单笔金额至少 ¥50,000.00。默认数据命中 89 笔，合计 ¥9,058,961.04，明细按金额降序展示前 10 笔。

<details>
<summary>前端运行截图</summary>

![正常批次、甘特图与风控结果](docs/screenshots/success-gantt.jpg)

![T3 模拟失败与下游熔断](docs/screenshots/t3-failure-topology.jpg)

</details>

## 接口与验证

| 接口 | 用途 |
| --- | --- |
| `GET /api/workflow` | 预置任务、并发默认值及模拟流水数量 |
| `POST /api/dry-run` | 校验配置，返回串并行耗时、关键路径及每个任务的预计起止偏移 |
| `POST /api/runs` | 启动异步批次，以 202 返回批次快照及 ID |
| `GET /api/runs/{run_id}` | 轮询节点状态、实测耗时、错误原因、扫描结果和归档摘要 |

预演和启动均提交 `max_workers` 和六项 `tasks`，每项提供 `id`、`dependencies` 和 `duration_ms`。T4 的 `duration_ms` 传 `null`，其余任务允许 1–30,000 ms。启动可额外传 `fail_task_id`。无效配置、活动批次冲突和不存在的批次分别返回 422、409 和 404。

在已创建的虚拟环境中运行：

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-test.txt
.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
npm.cmd run build --prefix frontend
```

交易流水保存在 `backend/data/finbatch.sqlite3`。单进程最多运行一个批次，内存中保留最近 20 批的状态，服务重启后重新开始。架构、排程口径与 AI 协作过程见 [DESIGN.md](DESIGN.md)。
