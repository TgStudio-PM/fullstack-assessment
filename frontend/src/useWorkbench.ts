import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import type { Run, Schedule, Task, Workflow } from './api';

type Assessment = { tasks: Task[]; workers: number; plan: Schedule };
type Notice = { kind: 'error' | 'warning' | 'success'; message: string };
const savedRunKey = 'finbatch.run.v1';

function describe(error: unknown) {
  return error instanceof ApiError ? error.message : '无法连接调度服务，请检查服务是否运行。';
}

function configurationKey(tasks: Task[], workers: number) {
  return JSON.stringify([workers, tasks.map((task) => [
    task.id, task.duration_ms, [...task.dependencies].sort(),
  ])]);
}

export function useWorkbench() {
  const [workflow, setWorkflow] = useState<Workflow>();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [workers, setWorkers] = useState(2);
  const [failure, setFailure] = useState('');
  const [assessment, setAssessment] = useState<Assessment>();
  const [run, setRun] = useState<Run>();
  const [busy, setBusy] = useState<'load' | 'evaluate' | 'start'>();
  const [notice, setNotice] = useState<Notice>();
  const [connectionLost, setConnectionLost] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function initialize() {
      setBusy('load');
      setNotice(undefined);
      try {
        const savedId = sessionStorage.getItem(savedRunKey);
        const [defaults, restored] = await Promise.all([
          api.workflow(signal),
          savedId ? api.run(savedId, signal).catch((error: unknown) => {
            if (!(error instanceof ApiError) || error.status !== 404) throw error;
            sessionStorage.removeItem(savedRunKey);
            return undefined;
          }) : undefined,
        ]);
        if (signal.aborted) return;
        const initialTasks = restored?.tasks ?? defaults.tasks;
        const initialWorkers = restored?.max_workers ?? defaults.max_workers;
        setWorkflow(defaults);
        setTasks(initialTasks);
        setWorkers(initialWorkers);
        setFailure(restored?.fail_task_id ?? '');
        const plan = restored?.plan ?? await api.evaluate(initialTasks, initialWorkers, signal);
        if (!signal.aborted) {
          setAssessment({ tasks: initialTasks, workers: initialWorkers, plan });
          setRun(restored);
        }
      } catch (error) {
        if (!signal.aborted) setNotice({ kind: 'error', message: describe(error) });
      } finally {
        if (!signal.aborted) setBusy(undefined);
      }
    }
    void initialize();
    return () => controller.abort();
  }, [loadAttempt]);

  const runningId = run?.status === 'RUNNING' ? run.id : undefined;
  useEffect(() => {
    if (!runningId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll(id: string) {
      try {
        const snapshot = await api.run(id, controller.signal);
        if (controller.signal.aborted) return;
        setConnectionLost(false);
        setRun(snapshot);
        if (snapshot.status !== 'RUNNING') return;
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) {
          sessionStorage.removeItem(savedRunKey);
          setRun(undefined);
          setConnectionLost(false);
          setNotice({ kind: 'warning', message: '批次已过期，可以重新启动。' });
          return;
        }
        setConnectionLost(true);
      }
      timer = setTimeout(() => void poll(id), 250);
    }
    timer = setTimeout(() => void poll(runningId), 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [runningId]);

  const dirty = !assessment || configurationKey(tasks, workers) !== configurationKey(assessment.tasks, assessment.workers);
  const locked = busy !== undefined || runningId !== undefined;

  async function evaluate() {
    if (locked || !workflow) return;
    setBusy('evaluate');
    setNotice(undefined);
    try {
      const plan = await api.evaluate(tasks, workers);
      sessionStorage.removeItem(savedRunKey);
      setRun(undefined);
      setAssessment({ tasks, workers, plan });
      setNotice({ kind: 'success', message: '调度评估完成，可以启动执行。' });
    } catch (error) {
      setNotice({ kind: 'error', message: describe(error) });
    } finally {
      setBusy(undefined);
    }
  }

  async function start() {
    if (locked || dirty) return;
    setBusy('start');
    setNotice(undefined);
    try {
      const snapshot = await api.start(tasks, workers, failure);
      sessionStorage.setItem(savedRunKey, snapshot.id);
      setRun(snapshot);
    } catch (error) {
      setNotice({ kind: 'error', message: describe(error) });
    } finally {
      setBusy(undefined);
    }
  }

  function applyTasks(next: Task[]) {
    setTasks(next);
    setNotice(undefined);
  }

  function changeWorkers(next: number) {
    setWorkers(next);
    setNotice(undefined);
  }

  return {
    workflow, tasks, workers, failure, setFailure, assessment, run, busy, locked, dirty,
    notice, connectionLost, evaluate, start, applyTasks, changeWorkers,
    retry: () => setLoadAttempt((attempt) => attempt + 1),
  };
}
