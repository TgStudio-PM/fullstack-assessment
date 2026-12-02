import { useEffect, useMemo, useState } from 'react';
import {
  Background, BackgroundVariant, getViewportForBounds, Handle, MarkerType, Position, ReactFlow,
  useReactFlow, useStore,
} from '@xyflow/react';
import type { Edge, Node, NodeProps } from '@xyflow/react';
import { CircleHelp, GitFork, ListTree } from 'lucide-react';
import type { Run, RunNode, Schedule, Status, Task } from './api';
import { elapsed, integer, statusText } from './format';
import { readPreference, savePreference } from './preferences';

type ScheduleView = 'topology' | 'timeline';
const viewPreference = 'finbatch.schedule-view.v1';

type TaskNode = Node<{
  task: Task;
  run?: RunNode;
  critical: boolean;
  inspect: (id: string) => void;
}, 'task'>;

export function StatusLabel({ status }: { status: Status }) {
  return <span className={`status-label ${status.toLowerCase()}`}>{statusText[status]}</span>;
}

function TaskCard({ data }: NodeProps<TaskNode>) {
  const { task, run, critical, inspect } = data;
  const status = run?.status ?? 'PENDING';
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <button type="button" className={`task-node nodrag nopan ${status.toLowerCase()} ${critical ? 'critical' : ''}`}
        aria-label={`${task.id} ${task.name} ${statusText[status]}`} onClick={() => inspect(task.id)}>
        <div className="task-node-title">
          <span className="task-id">{task.id}</span>
          <strong>{task.name}</strong>
        </div>
        <div className="task-node-meta">
          <StatusLabel status={status} />
          <span className="number">{run?.elapsed_ms == null ? `预计 ${elapsed(task.duration_ms)}` : elapsed(run.elapsed_ms)}</span>
        </div>
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </>
  );
}

const nodeTypes = { task: TaskCard };
const nodeWidth = 237;
const nodeHeight = 75;

function FitOnResize() {
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const { getNodes, getNodesBounds, setViewport, viewportInitialized } = useReactFlow();
  useEffect(() => {
    if (!viewportInitialized || !width || !height) return;
    const bounds = getNodesBounds(getNodes());
    void setViewport(getViewportForBounds(bounds, width, height, 0.2, 1.12, 0.045));
  }, [width, height, viewportInitialized, getNodes, getNodesBounds, setViewport]);
  return null;
}

function layout(tasks: Task[]) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const ranks = new Map<string, number>();
  function rank(taskId: string): number {
    const existing = ranks.get(taskId);
    if (existing !== undefined) return existing;
    const parents = byId.get(taskId)?.dependencies ?? [];
    const value = Math.max(-1, ...parents.map(rank)) + 1;
    ranks.set(taskId, value);
    return value;
  }
  const columns = new Map<number, Task[]>();
  for (const task of tasks) {
    const column = rank(task.id);
    const peers = columns.get(column) ?? [];
    peers.push(task);
    columns.set(column, peers);
  }
  return [...columns.entries()].flatMap(([column, peers]) => peers.map((task, row) => ({
    task,
    position: { x: column * 287, y: (row - (peers.length - 1) / 2) * 120 },
  })));
}

function Topology({ tasks, plan, run, inspect, night }: {
  tasks: Task[]; plan: Schedule; run?: Run; inspect: (id: string) => void; night: boolean;
}) {
  const placements = useMemo(() => layout(tasks), [tasks]);
  const path = plan.critical_path;
  const nodes: TaskNode[] = placements.map(({ task, position }) => ({
    id: task.id, type: 'task', position, width: nodeWidth, height: nodeHeight, focusable: false,
    data: { task, run: run?.nodes[task.id], critical: path.includes(task.id), inspect },
  }));
  const edges: Edge[] = tasks.flatMap((task) => task.dependencies.map((parent) => {
    const parentIndex = path.indexOf(parent);
    const critical = parentIndex >= 0 && path[parentIndex + 1] === task.id;
    const status = run?.nodes[task.id]?.status;
    const color = status === 'SKIPPED' ? 'var(--graph-skipped)' : critical ? 'var(--accent)' : 'var(--graph-edge)';
    return {
      id: `${parent}-${task.id}`, source: parent, target: task.id, focusable: false,
      type: 'smoothstep',
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 15, height: 15 },
      style: {
        stroke: color, strokeWidth: critical ? 2 : 1.5,
        strokeDasharray: status === 'SKIPPED' ? '6 5' : undefined,
      },
    };
  }));
  const layoutKey = tasks.map((task) => `${task.id}:${task.dependencies.join(',')}`).join(';');
  return (
    <div className="chart-scroll" aria-label="拓扑视图">
      <div className="topology">
        <ReactFlow key={layoutKey} nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          colorMode={night ? 'dark' : 'light'} minZoom={0.2} maxZoom={2}
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
          zoomOnScroll={false} panOnDrag={true} selectionOnDrag={false}
          aria-label="调度依赖拓扑">
          <Background variant={BackgroundVariant.Lines} gap={16} color="var(--graph-grid)" />
          <FitOnResize />
        </ReactFlow>
      </div>
    </div>
  );
}

function Timeline({ tasks, plan, run, inspect }: {
  tasks: Task[]; plan: Schedule; run?: Run; inspect: (id: string) => void;
}) {
  const maxDuration = Math.max(plan.parallel_ms, run?.elapsed_ms ?? 0, 1);
  const step = Math.max(1, Math.ceil(maxDuration / 4));
  const scale = step * 4;
  const axis = [0, step, 2 * step, 3 * step, scale];
  const span = (start: number, end: number) => ({
    left: `${start / scale * 100}%`, width: `${(end - start) / scale * 100}%`,
  });
  return (
    <div className="chart-scroll" aria-label="甘特视图">
      <div className="gantt">
        <div className="timeline-axis">
          <span>调度任务</span>
          <div className="axis-track">
            {axis.map((tick) => (
              <span key={tick} style={{ left: `${tick / scale * 100}%` }}>{integer.format(tick)}</span>
            ))}
          </div>
          <span className="timeline-label">预计 / 实际 (ms)</span>
        </div>
        {tasks.map((task) => {
          const planned = plan.windows[task.id];
          if (!planned) return null;
          const actual = run?.nodes[task.id];
          const finish = actual?.end_ms ?? run?.elapsed_ms ?? 0;
          const status = actual?.status ?? 'PENDING';
          return (
            <div className="timeline-row" key={task.id}>
              <button type="button" onClick={() => inspect(task.id)}>
                <span className="task-id">{task.id}</span> {task.name}
              </button>
              <div className="timeline-track">
                <span className={`timeline-bar estimated ${plan.critical_path.includes(task.id) ? 'critical' : ''}`}
                  title={`预计 ${elapsed(planned.start_ms)} → ${elapsed(planned.end_ms)}`}
                  aria-label={`${task.id} 预计 ${planned.start_ms} 到 ${planned.end_ms} 毫秒`}
                  style={span(planned.start_ms, planned.end_ms)} />
                {actual?.start_ms != null && <span className={`timeline-bar actual ${status.toLowerCase()}`}
                  title={`实际 ${elapsed(actual.start_ms)} → ${elapsed(finish)}`}
                  style={span(actual.start_ms, finish)} />}
              </div>
              <span className="timeline-label number">
                {integer.format(task.duration_ms)} / {actual?.elapsed_ms == null ? '—' : integer.format(actual.elapsed_ms)}
                {run && <StatusLabel status={status} />}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ScheduleCanvas({ tasks, plan, run, night }: { tasks: Task[]; plan?: Schedule; run?: Run; night: boolean }) {
  const [view, setView] = useState<ScheduleView>(() => readPreference(viewPreference) === 'timeline' ? 'timeline' : 'topology');
  const [inspected, setInspected] = useState<string>();
  const selected = tasks.find((task) => task.id === inspected);
  const info = selected ? run?.nodes[selected.id] : undefined;
  const window = selected ? plan?.windows[selected.id] : undefined;

  function changeView(next: ScheduleView) {
    setView(next);
    savePreference(viewPreference, next);
  }

  return (
    <section className="panel canvas-panel" aria-labelledby="canvas-title">
      <header className="panel-header">
        <h2 id="canvas-title"><GitFork size={18} /> 调度画布</h2>
        <div className="view-switch" role="group" aria-label="可视化视图">
          <button type="button" aria-pressed={view === 'topology'} onClick={() => changeView('topology')}>拓扑</button>
          <button type="button" aria-pressed={view === 'timeline'} onClick={() => changeView('timeline')}>
            <ListTree size={15} /> 甘特
          </button>
        </div>
      </header>
      {!plan ? <div className="chart-placeholder">完成调度评估后显示任务排期。</div>
        : view === 'topology' ? <Topology tasks={tasks} plan={plan} run={run} inspect={setInspected} night={night} />
          : <Timeline tasks={tasks} plan={plan} run={run} inspect={setInspected} />}
      <div className="canvas-foot">
        {selected && window ? (
          <>
            <strong>{selected.id} {selected.name}</strong>
            <span className="number">预计 {integer.format(window.start_ms)}–{elapsed(window.end_ms)}</span>
            {info?.skipped_at_ms != null && <span>跳过于 {elapsed(info.skipped_at_ms)}</span>}
            {info?.start_ms != null && <span>实际 {integer.format(info.start_ms)}–{info.end_ms == null ? '运行中' : elapsed(info.end_ms)}</span>}
            {(info?.reason || info?.output) && <span>{info.reason ?? info.output}</span>}
            <button className="text-button" type="button" onClick={() => setInspected(undefined)}>收起</button>
          </>
        ) : (
          <>
            <span className="legend-item"><i /> {view === 'topology' ? '理论关键路径' : '预计时间窗'}</span>
            {view === 'timeline' && <span className="legend-item actual-key"><i /> 实际时间窗</span>}
            <span className="canvas-hint"><CircleHelp size={13} /> 点击任务查看时间窗和运行详情</span>
          </>
        )}
      </div>
    </section>
  );
}
