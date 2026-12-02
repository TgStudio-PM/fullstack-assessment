import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { RotateCcw, X } from 'lucide-react';
import type { Task } from './api';
import { elapsed } from './format';

const minDuration = 1;
const maxDuration = 30_000;

function validDuration(duration: number) {
  return Number.isInteger(duration) && duration >= minDuration && duration <= maxDuration;
}

export function TaskEditor({ tasks, defaults, onClose, onSave }: {
  tasks: Task[]; defaults: Task[]; onClose: () => void; onSave: (tasks: Task[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(tasks);
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function update(id: string, change: Partial<Task>) {
    setDraft((current) => current.map((task) => task.id === id ? { ...task, ...change } : task));
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const invalid = draft.find((task) => task.id !== 'T4' && !validDuration(task.duration_ms));
    if (invalid) {
      setSubmitted(true);
      dialog.current?.querySelector<HTMLInputElement>(`#duration-${invalid.id}`)?.focus();
      return;
    }
    onSave(draft);
  }

  return (
    <dialog ref={dialog} className="task-editor" aria-labelledby="editor-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form noValidate onSubmit={save}>
        <header className="editor-header">
          <div>
            <h2 id="editor-title">任务配置</h2>
            <p>编辑预计耗时和前置依赖，应用后重新评估。</p>
          </div>
          <button className="icon-button" type="button" aria-label="关闭任务配置" onClick={onClose}><X size={19} /></button>
        </header>
        <div className="editor-body">
          {draft.map((task) => {
            const inputId = `duration-${task.id}`;
            const invalid = submitted && task.id !== 'T4' && !validDuration(task.duration_ms);
            return (
              <section key={task.id} className="edit-task" aria-labelledby={`edit-${task.id}`}>
                <div className="edit-task-heading">
                  <h3 id={`edit-${task.id}`}><span className="task-id">{task.id}</span> {task.name}</h3>
                  {task.id === 'T4' ? <span className="dynamic number">动态预估 · {elapsed(task.duration_ms)}</span>
                    : <label className="duration-input">
                      <span className="sr-only">{task.id} 预计耗时（毫秒）</span>
                      <input id={inputId} type="number" required min={minDuration} max={maxDuration} step={1}
                        aria-invalid={invalid ? true : undefined} aria-describedby={invalid ? `${inputId}-error` : undefined}
                        value={Number.isNaN(task.duration_ms) ? '' : task.duration_ms}
                        onChange={(event) => update(task.id, { duration_ms: event.currentTarget.valueAsNumber })} />
                      <span aria-hidden="true">ms</span>
                    </label>}
                </div>
                {invalid && <p className="field-error" id={`${inputId}-error`} role="alert">请输入 1–30,000 ms 的整数。</p>}
                <fieldset>
                  <legend>前置任务</legend>
                  <div className="dependency-options">
                    {draft.filter((other) => other.id !== task.id).map((other) => (
                      <label key={other.id} className="dependency-choice">
                        <input type="checkbox" aria-label={`${task.id} 依赖 ${other.id}`}
                          checked={task.dependencies.includes(other.id)}
                          onChange={(event) => update(task.id, {
                            dependencies: event.currentTarget.checked
                              ? [...task.dependencies, other.id].sort()
                              : task.dependencies.filter((id) => id !== other.id),
                          })} />
                        <span>{other.id}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </section>
            );
          })}
        </div>
        <footer className="editor-footer">
          <button type="button" className="button subtle" onClick={() => { setDraft(defaults); setSubmitted(false); }}><RotateCcw size={16} /> 恢复默认</button>
          <button type="submit" className="button primary">应用配置</button>
        </footer>
      </form>
    </dialog>
  );
}
