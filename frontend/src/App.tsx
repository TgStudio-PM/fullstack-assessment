import { useState } from 'react';
import {
  Activity, ArrowRight, BarChart3, ChevronDown, CircleAlert, CircleCheck, Moon, Play, Settings2, Sun, Workflow,
} from 'lucide-react';
import { elapsed } from './format';
import { RiskPanel } from './RiskPanel';
import { ScheduleCanvas } from './ScheduleCanvas';
import { TaskEditor } from './TaskEditor';
import { useWorkbench } from './useWorkbench';

type Theme = 'day' | 'night';

export function App() {
  const workbench = useWorkbench();
  const [editorOpen, setEditorOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.dataset.theme === 'night' ? 'night' : 'day');
  const { workflow, tasks, workers, failure, assessment, run, busy, locked, dirty, notice } = workbench;
  const plan = run?.plan ?? assessment?.plan;
  const displayTasks = run?.tasks ?? assessment?.tasks ?? [];
  const finished = run && run.status !== 'RUNNING';
  const failures = Object.entries(run?.nodes ?? {}).filter(([, node]) => node.status === 'FAILED');
  const failed = failures.find(([, node]) => node.failure_kind === 'EXECUTION') ?? failures[0];
  const simulated = failed?.[1].failure_kind === 'SIMULATED';
  let runStatus = run?.fail_task_id ? `批次运行中 · 模拟 ${run.fail_task_id}` : '批次运行中';
  if (run?.status === 'SUCCESS') runStatus = '批次成功';
  if (run?.status === 'FAILED') {
    const label = simulated ? '模拟失败已触发' : '批次执行异常';
    runStatus = failed ? `${label} · ${failed[0]}` : label;
  }
  const runTone = simulated ? 'simulated' : run?.status.toLowerCase();
  const feedback = workbench.connectionLost
    ? { kind: 'warning', message: '状态连接中断，正在重试…' }
    : notice ?? (dirty && assessment ? { kind: 'warning', message: '配置已变更，画布显示上次结果。请重新评估。' } : undefined);
  const delta = run?.status === 'SUCCESS' ? run.elapsed_ms - run.plan.parallel_ms : null;

  function changeTheme(next: Theme) {
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem('finbatch.theme.v1', next);
    } catch {
      // The active page can still switch themes when storage is unavailable.
    }
  }

  return (
    <>
      <header className="masthead">
        <div className="identity">
          <span className="brand-mark" aria-hidden="true"><Workflow size={23} strokeWidth={2} /></span>
          <h1>FinBatch Workbench</h1>
          <span className="product-name">金融日终风控调度工作台</span>
        </div>
        <div className="masthead-tools">
          <span className="environment"><i /> 本地模拟环境</span>
          <div className="view-switch theme-switch" role="group" aria-label="界面主题">
            <button type="button" aria-pressed={theme === 'day'} onClick={() => changeTheme('day')}><Sun size={16} /> 日间</button>
            <button type="button" aria-pressed={theme === 'night'} onClick={() => changeTheme('night')}><Moon size={16} /> 夜间</button>
          </div>
        </div>
      </header>

      <main className="workbench">
        <section className="panel control-rail" aria-labelledby="controls-title">
          <h2 id="controls-title">调度操作</h2>
          <div className="rail-settings">
            <label className="control">
              <span>并发上限</span>
              <span className="select-shell">
                <select value={workers} disabled={locked} onChange={(event) => workbench.changeWorkers(Number(event.target.value))}>
                  {[1, 2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}</option>)}
                </select><ChevronDown size={14} aria-hidden="true" />
              </span>
            </label>
            <label className="control">
              <span>模拟失败</span>
              <span className="select-shell">
                <select value={failure} disabled={locked} aria-describedby="failure-hint" onChange={(event) => workbench.setFailure(event.target.value)}>
                  <option value="">关闭</option>
                  {tasks.map((task) => <option value={task.id} key={task.id}>{task.id} · {task.name}</option>)}
                </select><ChevronDown size={14} aria-hidden="true" />
              </span>
            </label>
            <p className="control-hint" id="failure-hint">仅对下一次执行生效</p>
          </div>
          <div className="rail-actions">
            <button type="button" className="button subtle" disabled={locked || !workflow} onClick={() => setEditorOpen(true)}>
              <Settings2 size={16} /> 任务配置
            </button>
            <button type="button" className="button secondary" disabled={locked || !workflow} onClick={() => void workbench.evaluate()}>
              <BarChart3 size={16} /> {busy === 'evaluate' ? '评估中' : '调度评估'}
            </button>
            <button type="button" className="button primary" disabled={locked || dirty} onClick={() => void workbench.start()}>
              <Play size={15} fill="currentColor" /> {busy === 'start' ? '正在启动' : run?.status === 'RUNNING' ? '执行中' : '启动执行'}
            </button>
          </div>
          <div className="rail-feedback">
            {feedback ? <span className={`feedback ${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
              {feedback.kind === 'success' ? <CircleCheck size={16} /> : <CircleAlert size={16} />}
              {feedback.message}
            </span> : run ? <span className={`run-state ${runTone}`} role="status">
              {run.status === 'SUCCESS' ? <CircleCheck size={16} /> : <Activity size={16} />}
              {runStatus}
            </span> : <span className="run-state" role="status"><Activity size={16} /> {busy === 'load' ? '正在连接调度服务' : '等待启动'}</span>}
            {!workflow && busy === undefined && <button type="button" className="button subtle" onClick={workbench.retry}>重新连接</button>}
          </div>
        </section>

        <div className="workspace-content">
          <section className="panel metrics" aria-label="调度耗时摘要">
            <div className="metric"><h2>串行预估</h2><output>{elapsed(plan?.serial_ms)}</output></div>
            <div className="metric"><h2>并行预估</h2><output>{elapsed(plan?.parallel_ms)}</output></div>
            <div className="metric">
              <h2>{run?.status === 'FAILED' ? '运行至结束' : '实际耗时'}</h2>
              <div className="measured">
                <output className={runTone}>{elapsed(run?.elapsed_ms)}</output>
                {delta != null && <span className="delta" title="实际耗时减并行预估">{delta >= 0 ? '+' : '−'}{elapsed(Math.abs(delta))}</span>}
                {run && !finished && <Activity size={18} className="live-icon" />}
              </div>
            </div>
            <div className="metric path-metric">
              <h2>理论关键路径 <small>{elapsed(plan?.critical_path_ms)}</small></h2>
              <div className="critical-path" aria-label={plan?.critical_path.join(' 到 ')}>
                {plan ? plan.critical_path.map((id, index) => (
                  <span key={id}>{index > 0 && <ArrowRight size={14} aria-hidden="true" />}{id}</span>
                )) : '—'}
              </div>
            </div>
          </section>

          <ScheduleCanvas tasks={displayTasks} plan={plan} run={run} night={theme === 'night'} />
          <RiskPanel tradeCount={workflow?.trade_count} run={run} />
        </div>
      </main>

      {editorOpen && workflow && (
        <TaskEditor tasks={tasks} defaults={workflow.tasks} onClose={() => setEditorOpen(false)} onSave={(next) => {
          workbench.applyTasks(next);
          setEditorOpen(false);
        }} />
      )}
    </>
  );
}
