import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiClient } from '@/lib/api';
import { copyText, shortDate } from '@/lib/date';
import { ConfirmModal } from '@/components/Modal';
import { Icon } from '@/components/Icon';
import { Row } from './fields';

type Scope = 'read' | 'write';
interface ApiToken { id: string; name: string; scope: Scope; createdAt: string; lastUsedAt: string | null }
const SCOPE_LABELS: Record<Scope, string> = { write: 'Read and write', read: 'Read only' };

/** Personal access tokens that let an AI assistant use the workspace over MCP. */
export function ConnectionsGroup({ notify }: { notify: (message: string) => void }) {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [name, setName] = useState(''), [scope, setScope] = useState<Scope>('write');
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  const endpoint = `${window.location.origin}/api/mcp`;
  const fail = useCallback((err: unknown) => notify((err as Error).message), [notify]);
  const load = useCallback(() => ApiClient.query<ApiToken[]>('apiTokens:list').then(setTokens).catch(fail), [fail]);
  useEffect(() => { void load(); }, [load]);

  const copy = (text: string, what: string) => void copyText(text).then(() => notify(`${what} copied`)).catch(() => notify('Clipboard unavailable. Select the text and copy it instead.'));

  async function create(e: FormEvent) {
    e.preventDefault();
    const label = name.trim();
    if (!label) return;
    try {
      const { token } = await ApiClient.mutate<{ id: string; token: string }>('apiTokens:create', { name: label, scope });
      setCreated({ name: label, token });
      setName('');
      await load();
    } catch (err) {
      fail(err);
    }
  }

  function revoke(target: ApiToken) {
    setRevoking(null);
    void ApiClient.mutate('apiTokens:revoke', { id: target.id }).then(() => { notify('Token revoked'); void load(); }).catch(fail);
  }

  return <div className="settings-group" id="settings-connections"><span className="eyebrow">AI ASSISTANTS (MCP)</span>
    <p className="settings-description">Let an AI assistant such as Claude, Cursor or Hermes read and update your tasks, calendar, notes and projects through the Model Context Protocol. Give each assistant its own token so you can revoke one without the others. Tokens cannot reach your Authenticator codes, the contents of your files or your password.</p>
    <Row title="Server URL" hint={endpoint}><button className="icon-button" title="Copy server URL" aria-label="Copy server URL" onClick={() => copy(endpoint, 'Server URL')}><Icon name="copy" size={15}/></button></Row>

    {created && <div className="mt-4" role="status">
      <label className="form-label">New token for {created.name}<input readOnly value={created.token} onFocus={e => e.currentTarget.select()}/></label>
      <p className="settings-description">Copy it now: it is shown only this once. Assistants send it as the header <code>Authorization: Bearer &lt;token&gt;</code>.</p>
      <div className="settings-data-actions"><button className="button" onClick={() => copy(created.token, 'Token')}><Icon name="copy" size={14}/>Copy token</button><button className="button" onClick={() => setCreated(null)}>Done</button></div>
    </div>}

    {tokens?.map(t => <Row key={t.id} title={t.name} hint={`${SCOPE_LABELS[t.scope] ?? t.scope} · created ${shortDate(t.createdAt)} · ${t.lastUsedAt ? `last used ${shortDate(t.lastUsedAt)}` : 'never used'}`}>
      <button className="icon-button" title={`Revoke ${t.name}`} aria-label={`Revoke ${t.name}`} onClick={() => setRevoking(t)}><Icon name="trash" size={15}/></button>
    </Row>)}
    {tokens && !tokens.length && <p className="settings-description">No tokens yet.</p>}

    <form className="form-grid mt-4" onSubmit={create}>
      <label className="form-label">Token name<input required maxLength={60} placeholder="e.g. Claude, laptop" value={name} onChange={e => setName(e.target.value)}/></label>
      <label className="form-label">Access<select value={scope} onChange={e => setScope(e.target.value as Scope)}>{(Object.keys(SCOPE_LABELS) as Scope[]).map(s => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}</select></label>
      <div className="settings-data-actions" style={{ marginTop: 0 }}><button className="button" type="submit"><Icon name="plus" size={14}/>Create token</button></div>
    </form>

    {revoking && <ConfirmModal title="Revoke this token?" message={`Assistants using "${revoking.name}" lose access to this workspace straight away.`} confirmLabel="Revoke" onClose={() => setRevoking(null)} onConfirm={() => revoke(revoking)}/>}
  </div>;
}
