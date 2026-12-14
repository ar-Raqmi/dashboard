import { createMcpHandler, McpServer, preloadSchemas } from '@modelcontextprotocol/server';
import { requireApiToken } from '../auth';
import { dateIn } from '../dates';
import type { Db, Env } from '../db';
import { services, type Services } from '../procedures';
import { TOOLS, type Tool, type ToolContext } from './tools';

// Build the SDK's protocol schemas while the isolate loads, not inside the first request's CPU budget.
preloadSchemas();

const INSTRUCTIONS = `A personal workspace: tasks, calendar events, notes, goals (called Projects in the app) and files.
Dates are YYYY-MM-DD and times HH:MM in the workspace's time zone; call get_today to learn today's date and zone before reasoning about "today", "tomorrow" or "overdue".
Look items up with a list_* tool to get ids before changing or deleting them.`;

const ANNOTATIONS = {
  read: { readOnlyHint: true },
  write: { readOnlyHint: false, destructiveHint: false },
  delete: { readOnlyHint: false, destructiveHint: true },
} as const;

/** Serves /api/mcp: a stateless MCP server over Streamable HTTP, authenticated by a personal API token. */
export class McpEndpoint {
  constructor(private readonly db: Db, private readonly env: Env) {}

  async handle(request: Request): Promise<Response> {
    const { user, scope } = await requireApiToken(this.db, request);
    const s = services(this.db, this.env, user);
    const timeZone = await this.timeZone(s, request);
    const context: ToolContext = { s, timeZone, today: dateIn(timeZone) };
    const tools = TOOLS.filter(t => scope === 'write' || t.access === 'read');
    // `legacy: 'stateless'` also answers 2025-era clients, which still open with an initialize handshake.
    return createMcpHandler(() => this.server(tools, context), { legacy: 'stateless' }).fetch(request);
  }

  /** 'auto' means "follow the device"; for an API caller the nearest equivalent is the zone Cloudflare places its IP in. */
  private async timeZone(s: Services, request: Request) {
    const { timezone } = await s.settings.get();
    if (timezone !== 'auto') return timezone;
    return (request as Request & { cf?: { timezone?: string } }).cf?.timezone || 'UTC';
  }

  private server(tools: Tool[], context: ToolContext) {
    const server = new McpServer({ name: 'dashboard', version: '1.0.0' }, { instructions: INSTRUCTIONS });
    for (const t of tools) {
      server.registerTool(t.name, { description: t.description, inputSchema: t.input, annotations: ANNOTATIONS[t.access] }, async args => {
        const result = await t.run(context, args as Record<string, unknown>);
        return { content: [{ type: 'text', text: JSON.stringify(result ?? { success: true }) }] };
      });
    }
    return server;
  }
}
