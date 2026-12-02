import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { RotateCcw, X } from 'lucide-react';
import type { Task } from './api';
import { elapsed } from './format';

export function TaskEditor({ tasks, defaults, onClose, onSave }: {
  tasks: Task[]; defaults: Task[]; onClose: () => void; onSave: (tasks: Task[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(tasks);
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
    onSave(draft);
  }

  return (
    <dialog ref={dialog} className="task-editor" aria-labelledby="editor-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form onSubmit={save}>
        <header className="editor-header">
          <div>
            <h2 id="editor-title">任务配置</h2>
            <p>编辑预计耗时和前置依赖，应用后重新评估。</p>
          </div>
          <button className="icon-button" type="button" aria-label="关闭任务配置" onClick={onClose}><X size={19} /></button>
        </header>
        <div className="editor-body">
          {draft.map((task) => (
            <section key={task.id} className="edit-task" aria-labelledby={`edit-${task.id}`}>
              <div className="edit-task-heading">
                <h3 id={`edit-${task.id}`}><span className="task-id">{task.id}</span> {task.name}</h3>
                {task.id === 'T4' ? <span className="dynamic number">动态预估 · {elapsed(task.duration_ms)}</span>
                  : <label className="duration-input">
                    <span className="sr-only">{task.id} 预计耗时（毫秒）</span>
                    <input type="number" required min={1} max={30000} step={1}
                      value={Number.isNaN(task.duration_ms) ? '' : task.duration_ms}
                      onChange={(event) => update(task.id, { duration_ms: event.currentTarget.valueAsNumber })} />
                    <span>ms</span>
                  </label>}
              </div>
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
          ))}
        </div>
        <footer className="editor-footer">
          <button type="button" className="button subtle" onClick={() => setDraft(defaults)}><RotateCcw size={16} /> 恢复默认</button>
          <button type="submit" className="button primary">应用配置</button>
        </footer>
      </form>
    </dialog>
  );
}
