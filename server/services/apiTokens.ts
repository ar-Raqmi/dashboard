import { hashToken, TOKEN_SCOPES } from '../auth';
import { assert, iso, nowIso, uuid } from '../db';
import { BaseService, oneOf, reqStr } from './base';

const MAX_TOKENS = 20;
/** A recognisable prefix lets secret scanners (and people) spot a leaked token. */
const TOKEN_PREFIX = 'dash_';

interface TokenRow { id: string; name: string; scope: string; createdAt: string; lastUsedAt: string | null }

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Personal access tokens for AI assistants on the MCP endpoint. The plaintext is returned once, at creation, and never stored. */
export class ApiTokenService extends BaseService {
  async list() {
    const rows = await this.db.all<TokenRow>('SELECT id, name, scope, createdAt, lastUsedAt FROM ApiToken WHERE userId = ? ORDER BY createdAt DESC', this.user.id);
    return rows.map(r => ({ id: r.id, name: r.name, scope: r.scope, createdAt: iso(r.createdAt), lastUsedAt: iso(r.lastUsedAt) }));
  }

  async create(args: { name?: unknown; scope?: unknown }) {
    const name = reqStr(args.name, 'Token name', 60);
    const scope = oneOf(args.scope, TOKEN_SCOPES, 'read');
    const count = await this.db.first<{ c: number }>('SELECT COUNT(*) c FROM ApiToken WHERE userId = ?', this.user.id);
    assert((count?.c ?? 0) < MAX_TOKENS, 400, `You can keep at most ${MAX_TOKENS} tokens. Revoke one first.`);
    const id = uuid(), token = TOKEN_PREFIX + base64url(crypto.getRandomValues(new Uint8Array(32)));
    await this.db.run(
      'INSERT INTO ApiToken (id, userId, name, tokenHash, scope, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
      id, this.user.id, name, await hashToken(token), scope, nowIso(),
    );
    return { id, token };
  }

  async revoke(args: { id?: unknown }) {
    const row = await this.owned<TokenRow>('ApiToken', args.id, 'Token');
    await this.db.run('DELETE FROM ApiToken WHERE id = ?', row.id);
    return { success: true };
  }
}
