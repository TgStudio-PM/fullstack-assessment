export type Status = 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';

export type Task = {
  id: string;
  name: string;
  duration_ms: number;
  dependencies: string[];
};

export type Window = { start_ms: number; end_ms: number };

export type Schedule = {
  serial_ms: number;
  parallel_ms: number;
  critical_path: string[];
  critical_path_ms: number;
  windows: Record<string, Window>;
};

export type Workflow = {
  tasks: Task[];
  trade_count: number;
  max_workers: number;
};

export type RunNode = {
  status: Status;
  start_ms: number | null;
  end_ms: number | null;
  elapsed_ms: number | null;
  skipped_at_ms: number | null;
  failure_kind: 'SIMULATED' | 'EXECUTION' | null;
  reason: string | null;
  output: string | null;
};

export type Trade = {
  trade_id: string;
  account_id: string;
  trade_type: string;
  amount_cents: number;
  risk_level: 'HIGH';
};

export type RiskResult = {
  scanned_count: number;
  matched_count: number;
  matched_amount_cents: number;
  threshold_cents: number;
  samples: Trade[];
};

export type Run = {
  id: string;
  started_at: string;
  tasks: Task[];
  max_workers: number;
  fail_task_id: string | null;
  nodes: Record<string, RunNode>;
  plan: Schedule;
  status: 'RUNNING' | 'SUCCESS' | 'FAILED';
  elapsed_ms: number;
  risk_result: RiskResult | null;
};

type ErrorDetail = {
  message?: string;
  cycle?: string[];
  run_id?: string;
};

export class ApiError extends Error {
  constructor(readonly status: number, readonly detail: ErrorDetail) {
    super(detail.message ?? '请求失败，请稍后重试。');
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/${path}`, { cache: 'no-store', ...options });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: ErrorDetail | unknown[] } | null;
    const detail = body?.detail;
    throw new ApiError(response.status, Array.isArray(detail)
      ? { message: '配置无效。请填写整数耗时（1–30,000 ms）和有效并发数。' }
      : detail ?? {});
  }
  return response.json() as Promise<T>;
}

function config(tasks: Task[], workers: number) {
  return {
    max_workers: workers,
    tasks: tasks.map(({ id, duration_ms, dependencies }) => ({
      id,
      dependencies,
      duration_ms: id === 'T4' ? null : duration_ms,
    })),
  };
}

function post(data: object, signal?: AbortSignal): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  };
}

export const api = {
  workflow: (signal: AbortSignal) => request<Workflow>('workflow', { signal }),
  evaluate: (tasks: Task[], workers: number, signal?: AbortSignal) =>
    request<Schedule>('dry-run', post(config(tasks, workers), signal)),
  start: (tasks: Task[], workers: number, failure: string) =>
    request<Run>('runs', post({ ...config(tasks, workers), fail_task_id: failure || null })),
  run: (id: string, signal?: AbortSignal) => request<Run>(`runs/${encodeURIComponent(id)}`, { signal }),
};
