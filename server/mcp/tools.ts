import { z } from 'zod';
import { assert } from '../db';
import { addDays } from '../dates';
import type { Services } from '../procedures';
import { PRIORITIES, STATUSES } from '../services/tasks';

/** Everything a tool call needs: the caller's services and "today" in the workspace's time zone. */
export interface ToolContext {
  s: Services;
  today: string;
  timeZone: string;
}

/** `read` tools are offered to every token; `write` and `delete` only to tokens with the write scope. */
export type ToolAccess = 'read' | 'write' | 'delete';

export interface Tool {
  name: string;
  description: string;
  access: ToolAccess;
  input: z.ZodObject;
  run(ctx: ToolContext, args: Record<string, unknown>): Promise<unknown>;
}

/** Keeps each tool's `run` typed against its own schema while the list stays one homogeneous array. */
const tool = <S extends z.ZodObject>(spec: { name: string; description: string; access: ToolAccess; input: S; run(ctx: ToolContext, args: z.infer<S>): Promise<unknown> }): Tool => spec as Tool;

const date = (what: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').describe(`${what} (YYYY-MM-DD)`);
const time = (what: string) => z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM').describe(`${what} (HH:MM, 24-hour)`);
const id = (what: string) => z.string().min(1).describe(`The ${what} id`);
const rrule = z.string().describe('Repeat rule in RRULE form without the "RRULE:" prefix, e.g. FREQ=WEEKLY;BYDAY=MO,WE or FREQ=MONTHLY;COUNT=6');
const noArgs = z.object({});
const DEFAULT_EVENT_DAYS = 30;
const NOTE_PREVIEW = 200;

export const TOOLS: Tool[] = [
  tool({
    name: 'get_today',
    access: 'read',
    description: "Today's date and time zone, open tasks due today or overdue, today's calendar events and the prayer times. Start here for \"what is on today\".",
    input: noArgs,
    async run({ s, today, timeZone }) {
      const [{ tasks }, events, prayer] = await Promise.all([
        s.tasks.list({ today }),
        s.events.list({ today }),
        s.prayer.today({ date: today }).catch((err: Error) => ({ unavailable: err.message })),
      ]);
      return {
        today, timeZone,
        tasksDue: tasks.filter(t => t.status !== 'completed' && t.dueDate && t.dueDate <= today),
        events: events.filter(e => e.date === today),
        prayer,
      };
    },
  }),
  tool({
    name: 'list_tasks',
    access: 'read',
    description: 'List tasks. A repeating task appears once, with dueDate set to its next open occurrence.',
    input: z.object({ status: z.enum(['open', 'all', ...STATUSES]).optional().describe('open (default) = pending or in_progress') }),
    async run({ s, today }, { status = 'open' }) {
      const { tasks } = await s.tasks.list({ today });
      if (status === 'all') return tasks;
      return tasks.filter(t => (status === 'open' ? t.status !== 'completed' : t.status === status));
    },
  }),
  tool({
    name: 'list_events',
    access: 'read',
    description: `Calendar events between two dates, with repeating events expanded into single occurrences. Defaults to today and the next ${DEFAULT_EVENT_DAYS} days.`,
    input: z.object({ from: date('First day').optional(), to: date('Last day').optional() }),
    async run({ s, today }, { from = today, to = addDays(from, DEFAULT_EVENT_DAYS) }) {
      return (await s.events.list({ today })).filter(e => e.date >= from && e.date <= to);
    },
  }),
  tool({
    name: 'list_notes',
    access: 'read',
    description: `Notes, newest first, with a ${NOTE_PREVIEW}-character preview. Pass a query to search titles and contents. Use get_note for the full text.`,
    input: z.object({ query: z.string().optional().describe('Case-insensitive text to look for') }),
    async run({ s }, { query }) {
      const needle = query?.trim().toLowerCase();
      return (await s.notes.list())
        .filter(n => !needle || `${n.title}\n${n.content}`.toLowerCase().includes(needle))
        .map(({ content, ...note }) => ({ ...note, preview: content.slice(0, NOTE_PREVIEW) }));
    },
  }),
  tool({
    name: 'get_note',
    access: 'read',
    description: 'One note with its full Markdown content.',
    input: z.object({ id: id('note') }),
    async run({ s }, { id: noteId }) {
      const note = (await s.notes.list()).find(n => n.id === noteId);
      assert(note, 404, 'Note not found');
      return note;
    },
  }),
  tool({
    name: 'list_goals',
    access: 'read',
    description: 'Goals (shown as Projects in the app) with their milestones and progress.',
    input: noArgs,
    run: ({ s }) => s.goals.list(),
  }),
  tool({
    name: 'list_files',
    access: 'read',
    description: 'Files and folders in one folder (the root by default), or every starred item. Metadata only, never file contents.',
    input: z.object({ folderId: id('folder').optional(), starred: z.boolean().optional() }),
    run: ({ s }, { folderId, starred }) => s.files.list({ parentId: folderId, starred }),
  }),

  tool({
    name: 'create_task',
    access: 'write',
    description: 'Create a task. Returns its id.',
    input: z.object({
      title: z.string().min(1),
      dueDate: date('Due date').optional(),
      priority: z.enum(PRIORITIES).optional().describe('Defaults to medium'),
      description: z.string().optional().describe('Markdown details'),
      rrule: rrule.optional(),
    }),
    run: async ({ s }, args) => ({ id: await s.tasks.create(args) }),
  }),
  tool({
    name: 'update_task',
    access: 'write',
    description: 'Change a task. Only the fields you pass change; pass null to clear dueDate or rrule.',
    input: z.object({
      id: id('task'),
      title: z.string().min(1).optional(),
      dueDate: date('Due date').nullable().optional(),
      priority: z.enum(PRIORITIES).optional(),
      status: z.enum(STATUSES).optional(),
      description: z.string().optional(),
      rrule: rrule.nullable().optional(),
    }),
    run: ({ s, today }, args) => s.tasks.update({ ...args, today }),
  }),
  tool({
    name: 'complete_task',
    access: 'write',
    description: 'Mark a task done. For a repeating task this completes one occurrence: the one given, or the next open one.',
    input: z.object({ id: id('task'), occurrenceDate: date('Occurrence to complete').optional() }),
    run: ({ s, today }, args) => s.tasks.complete({ ...args, today }),
  }),
  tool({
    name: 'delete_task',
    access: 'delete',
    description: 'Delete a task permanently, including every occurrence of a repeating one.',
    input: z.object({ id: id('task') }),
    run: ({ s }, args) => s.tasks.remove(args),
  }),

  tool({
    name: 'create_event',
    access: 'write',
    description: 'Create a calendar event. Without startTime it is an all-day event. Returns its id.',
    input: z.object({
      title: z.string().min(1),
      date: date('Day of the event, or of the first occurrence'),
      startTime: time('Start').optional(),
      endTime: time('End').optional(),
      rrule: rrule.optional(),
    }),
    run: async ({ s }, args) => ({ id: await s.events.create(args) }),
  }),
  tool({
    name: 'update_event',
    access: 'write',
    description: 'Change a calendar event (for a repeating event, the whole series). Only the fields you pass change; pass null to clear a time or the rrule.',
    input: z.object({
      id: id('event'),
      title: z.string().min(1).optional(),
      date: date('New date').optional(),
      startTime: time('Start').nullable().optional(),
      endTime: time('End').nullable().optional(),
      allDay: z.boolean().optional(),
      rrule: rrule.nullable().optional(),
    }),
    run: ({ s }, args) => s.events.update(args),
  }),
  tool({
    name: 'delete_event',
    access: 'delete',
    description: 'Delete a calendar event permanently, including every occurrence of a repeating one.',
    input: z.object({ id: id('event') }),
    run: ({ s }, args) => s.events.remove(args),
  }),

  tool({
    name: 'create_note',
    access: 'write',
    description: 'Create a Markdown note. Returns its id.',
    input: z.object({ title: z.string().optional(), content: z.string(), pinned: z.boolean().optional() }),
    run: async ({ s }, args) => ({ id: await s.notes.create(args) }),
  }),
  tool({
    name: 'update_note',
    access: 'write',
    description: 'Change a note. Only the fields you pass change; content replaces the whole text.',
    input: z.object({ id: id('note'), title: z.string().optional(), content: z.string().optional(), pinned: z.boolean().optional() }),
    run: ({ s }, args) => s.notes.update(args),
  }),
  tool({
    name: 'delete_note',
    access: 'delete',
    description: 'Delete a note permanently.',
    input: z.object({ id: id('note') }),
    run: ({ s }, args) => s.notes.remove(args),
  }),

  tool({
    name: 'create_goal',
    access: 'write',
    description: 'Create a goal (a Project in the app), optionally with milestones. Returns its id.',
    input: z.object({ title: z.string().min(1), milestones: z.array(z.string()).optional() }),
    run: async ({ s }, args) => ({ id: await s.goals.create(args) }),
  }),
  tool({
    name: 'add_milestone',
    access: 'write',
    description: "Add a milestone to a goal. Returns the goal's new progress.",
    input: z.object({ goalId: id('goal'), label: z.string().min(1) }),
    run: ({ s }, args) => s.goals.addMilestone(args),
  }),
  tool({
    name: 'update_milestone',
    access: 'write',
    description: "Rename a milestone or mark it done or not done. Returns the goal's new progress.",
    input: z.object({ id: id('milestone'), label: z.string().min(1).optional(), completed: z.boolean().optional() }),
    run: ({ s }, args) => s.goals.updateMilestone(args),
  }),
];
