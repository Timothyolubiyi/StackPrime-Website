import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { ROLE_LABEL, copyText, fmtDate, fmtDateTime } from '../format';
import type { ApiKeyRow, Role } from '../types';
import { Button, Empty, Field, Loaded, Notice, Page, Panel, useAction, useLoad } from '../ui';

const KEY_ROLES: { role: Role; help: string }[] = [
  { role: 'STANDARD_USER', help: 'Read what the organisation is entitled to' },
  { role: 'IT_ADMIN', help: 'Also read devices' },
  { role: 'AUDITOR', help: 'Read devices and the activity log (owners only)' },
];

export function ApiKeys() {
  const { can } = useAuth();
  const list = useLoad(() => api<{ keys: ApiKeyRow[] }>('/v1/api-keys'), []);
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('STANDARD_USER');
  const [made, setMade] = useState<{ key: string; name: string } | null>(null);
  const { busy, error, run } = useAction();

  if (!can('apikeys:manage')) {
    return <Page title="API keys"><Notice>Only an owner or IT admin can manage API keys.</Notice></Page>;
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setMade(null);
    const r = await run(() => api<{ key: string; name: string }>('/v1/api-keys', { method: 'POST', body: { name: name.trim(), roles: [role] } }));
    if (r) { setMade(r); setName(''); list.reload(); }
  }
  async function revoke(k: ApiKeyRow) {
    if (!window.confirm(`Revoke "${k.name}"? Anything using it stops working immediately.`)) return;
    const r = await run(() => api(`/v1/api-keys/${k.id}`, { method: 'DELETE' }).then(() => true));
    if (r) list.reload();
  }

  return (
    <Page title="API keys" intro="Let scripts and other systems read your organisation's data without a person signing in.">
      {made && (
        <Panel title={`Key created: ${made.name}`}>
          <Notice kind="warn">Copy it now. For your security it is not shown again.</Notice>
          <p className="mono" style={{ background: 'var(--steel-wash)', padding: '.6rem .8rem', borderRadius: 6 }}>{made.key}</p>
          <div><Button kind="quiet" onClick={() => copyText(made.key)}>Copy the key</Button></div>
        </Panel>
      )}

      <div className="split">
        <Panel title="Create a key">
          <form className="form" onSubmit={create}>
            {error && <Notice kind="bad">{error}</Notice>}
            <Field label="Name" hint="So you can recognise it later, for example &ldquo;Nightly report&rdquo;."><input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Access">
              <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {KEY_ROLES.map((r) => <option key={r.role} value={r.role}>{ROLE_LABEL[r.role]}: {r.help}</option>)}
              </select>
            </Field>
            <Button type="submit" busy={busy}>Create key</Button>
          </form>
        </Panel>
        <Panel title="Using a key">
          <p className="small">Send it in the <span className="mono">Authorization</span> header:</p>
          <p className="mono small" style={{ background: 'var(--steel-wash)', padding: '.6rem .8rem', borderRadius: 6 }}>
            curl -H &quot;Authorization: ApiKey spk_…&quot; {window.location.origin}/v1/entitlements
          </p>
          <p className="small muted">Keys can only read. They cannot buy, download, or change who has access.</p>
        </Panel>
      </div>

      <Panel title="Active keys">
        <Loaded state={list}>
          {({ keys }) =>
            keys.length === 0 ? (
              <Empty title="No keys yet" />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Name</th><th>Starts with</th><th>Access</th><th>Created</th><th>Last used</th><th /></tr></thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k.id}>
                        <td>{k.name}</td>
                        <td className="mono">{k.prefix}…</td>
                        <td>{k.roles.map((r) => ROLE_LABEL[r]).join(', ')}</td>
                        <td>{fmtDate(k.createdAt)}</td>
                        <td>{k.lastUsedAt ? fmtDateTime(k.lastUsedAt) : 'Never'}</td>
                        <td><Button small kind="danger" busy={busy} onClick={() => revoke(k)}>Revoke</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Loaded>
      </Panel>
    </Page>
  );
}
