import { useEffect, useRef, useState } from 'react';
import { useStore, type Priority, type TaskStatus, type TaskView } from '@/store';
import { DateField } from '@/components/DateField';
import { shortDate } from '@/lib/date';
import { initialsOf } from '@/lib/text';
import { Icon } from '@/components/Icon';
import { repeatLabel } from '@/features/tasks/NewTaskModal';

export const statusLabel = (s: TaskStatus) => (s === 'completed' ? 'Completed' : s === 'in_progress' ? 'In progress' : 'To do');

interface TaskDrawerProps {
  task?: TaskView;
  onClose: () => void;
  onDelete: (task: TaskView) => void;
  onNotice: (message: string) => void;
}

/**
 * A slide-over panel for the selected task. It keeps the last task on screen while it slides out, so closing
 * (or deleting) animates instead of vanishing, and its header and footer stay put while the body scrolls.
 */
export function TaskDrawer({ task, onClose, onDelete, onNotice }: TaskDrawerProps) {
  const [shown, setShown] = useState(task);
  if (task && task !== shown) setShown(task);
  const open = !!task;
  const closing = !open && !!shown;
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    return () => {
      const focus = document.activeElement;
      if (!focus || focus === document.body || panel.current?.contains(focus)) previous?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!shown) return null;
  return <>
    <button className={`task-drawer-scrim ${closing ? 'closing' : ''}`} tabIndex={-1} aria-label="Close task details" onClick={onClose}/>
    <aside ref={panel} className={`task-drawer ${closing ? 'closing' : ''}`} aria-label="Task details" tabIndex={-1} inert={closing}
      onAnimationEnd={e => { if (closing && e.target === e.currentTarget) setShown(undefined); }}>
      <TaskDetail key={shown.id} task={shown} onClose={onClose} onDelete={onDelete} onNotice={onNotice}/>
    </aside>
  </>;
}

function TaskDetail({ task, onClose, onDelete, onNotice }: TaskDrawerProps & { task: TaskView }) {
  const updateTask = useStore(s => s.updateTask), toggleTask = useStore(s => s.toggleTask), mutate = useStore(s => s.mutate);
  const profileName = useStore(s => s.settings?.profileName || '');
  const [editingTitle, setEditingTitle] = useState(false);
  const fail = (err: unknown) => onNotice((err as Error).message);
  const update = (patch: Parameters<typeof updateTask>[1]) => void updateTask(task.id, patch).catch(fail);
  const done = task.status === 'completed';

  return <>
    <header className="task-drawer-head">
      <span>{task.isRecurring ? 'REPEATING TASK' : 'TASK'}</span>
      <button className="icon-button compact" onClick={onClose} title="Close (Esc)" aria-label="Close task details"><Icon name="close" size={16}/></button>
    </header>
    <div className="task-drawer-body">
      {editingTitle
        ? <input className="note-title-input" aria-label="Task name" autoFocus defaultValue={task.title} maxLength={300} onBlur={e => { setEditingTitle(false); const v = e.target.value.trim(); if (v && v !== task.title) update({ title: v }); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditingTitle(false); }}/>
        : <h2 onDoubleClick={() => setEditingTitle(true)} title="Double-click to rename">{task.title}</h2>}
      <button className={`button detail-complete ${done ? 'completed' : ''}`} onClick={() => void toggleTask(task).then(() => task.isRecurring && onNotice('Occurrence completed. Next one scheduled.')).catch(fail)}><Icon name="check" size={15}/>{done ? 'Completed' : task.isRecurring ? 'Complete this occurrence' : 'Mark complete'}</button>
      <div className="detail-fields">
        <label className="detail-field"><span>Status</span><select value={task.status} disabled={task.isRecurring} onChange={e => update({ status: e.target.value as TaskStatus })}><option value="pending">To do</option><option value="in_progress">In progress</option><option value="completed">Completed</option></select></label>
        <label className="detail-field"><span>Priority</span><select value={task.priority} onChange={e => update({ priority: e.target.value as Priority })}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
        <label className="detail-field"><span>{task.isRecurring ? 'Next date' : 'Due date'}</span><DateField label="Task due date" value={task.dueDate || ''} disabled={task.isRecurring} onChange={value => update({ dueDate: value || null })}/></label>
        {task.rrule && <div className="detail-field"><span>Repeat</span><span className="detail-repeat"><span>{repeatLabel(task.rrule)}</span><button className="text-button" onClick={() => void mutate('tasks:update', { id: task.id, clearRecurrence: true }, ['tasks']).then(() => onNotice('Task no longer repeats')).catch(fail)}>Stop repeating</button></span></div>}
      </div>
      <label className="description-label">Description<textarea defaultValue={task.description} onBlur={e => { if (e.target.value !== task.description) update({ description: e.target.value }); }} placeholder="Add a little context..." rows={4}/></label>
      <div className="detail-activity"><h3>Activity</h3><div><span className="avatar mini-avatar">{initialsOf(profileName)}</span><p>Added to your workspace<small>Created {shortDate(task.createdAt)}{task.isRecurring ? ` · ${repeatLabel(task.rrule)}` : ''}</small></p></div></div>
    </div>
    <footer className="task-drawer-foot">
      <button className="text-button danger-button" onClick={() => onDelete(task)}><Icon name="trash" size={14}/>Delete task</button>
    </footer>
  </>;
}
