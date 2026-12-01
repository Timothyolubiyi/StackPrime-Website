import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { PLATFORM_LABEL, copyText, fmtDate, fmtDateTime } from '../format';
import type { DeviceRow, DeviceUsage } from '../types';
import { Badge, Button, Empty, Field, Loaded, Notice, Page, Panel, useAction, useLoad } from '../ui';

const AGENT_NAME: Record<string, string> = { 'sp-vas': 'spvas-agent', 'sp-fast': 'spfast-agent' };

export function Devices() {
  const { me, can } = useAuth();
  if (!me?.org) {
    return (
      <Page title="Devices" intro="Devices belong to an organisation.">
        <Empty title="Create an organisation first"><Link to="/organisation">Create one</Link>, then you can register devices.</Empty>
      </Page>
    );
  }
  return <DeviceList manage={can('devices:manage')} />;
}

function DeviceList({ manage }: { manage: boolean }) {
  const list = useLoad(() => api<{ usage: DeviceUsage[]; devices: DeviceRow[] }>('/v1/devices'), []);
  const { busy, error, run } = useAction();

  async function remove(d: DeviceRow) {
    if (!window.confirm(`Remove ${d.hostname}? The agent on it stops working, and its place is freed.`)) return;
    const r = await run(() => api(`/v1/devices/${d.id}`, { method: 'DELETE' }).then(() => true));
    if (r) list.reload();
  }

  return (
    <Page title="Devices" intro="Computers running a StackPrime agent for your organisation.">
      {error && <Notice kind="bad">{error}</Notice>}
      <Loaded state={list}>
        {({ usage, devices }) => (
          <>
            {usage.length > 0 && (
              <Panel title="Places in use">
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Product</th><th className="num">In use</th><th className="num">Allowed</th></tr></thead>
                    <tbody>
                      {usage.map((u) => (
                        <tr key={u.product.slug}>
                          <td>{u.product.name}</td>
                          <td className="num">{u.active}</td>
                          <td className="num">{u.limit === null ? 'Unlimited' : u.limit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}

            <Panel title="Registered devices">
              {devices.length === 0 ? (
                <Empty title="No devices yet">{manage ? 'Create an enrolment code below, then install the agent on a computer.' : 'An owner or IT admin can add devices.'}</Empty>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Computer</th><th>Product</th><th>System</th><th>Agent</th><th>Status</th><th>Last seen</th>{manage && <th />}</tr></thead>
                    <tbody>
                      {devices.map((d) => (
                        <tr key={d.id}>
                          <td>{d.hostname}</td>
                          <td>{d.product.name}</td>
                          <td>{PLATFORM_LABEL[d.platform] ?? d.platform} <span className="muted small">{d.arch}</span></td>
                          <td className="mono">{d.agentVersion}</td>
                          <td>{d.status === 'revoked' ? <Badge tone="bad">Removed</Badge> : d.online ? <Badge tone="good">Online</Badge> : <Badge tone="warn">Offline</Badge>}</td>
                          <td>{d.lastSeenAt ? fmtDateTime(d.lastSeenAt) : 'Never'}</td>
                          {manage && <td>{d.status === 'active' && <Button small kind="danger" busy={busy} onClick={() => remove(d)}>Remove</Button>}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            {manage && <AddDevice products={usage.map((u) => u.product)} />}
          </>
        )}
      </Loaded>
    </Page>
  );
}

function AddDevice({ products }: { products: { slug: string; name: string }[] }) {
  const [slug, setSlug] = useState('');
  const [made, setMade] = useState<{ token: string; expiresAt: string; product: string } | null>(null);
  const { busy, error, run } = useAction();
  const chosen = slug || products[0]?.slug || '';

  async function create(e: FormEvent) {
    e.preventDefault();
    setMade(null);
    const r = await run(() => api<{ token: string; expiresAt: string; product: string }>('/v1/devices/enrol-tokens', { method: 'POST', body: { productSlug: chosen } }));
    if (r) setMade(r);
  }
  const server = window.location.origin;
  const agent = AGENT_NAME[made?.product ?? chosen] ?? `${made?.product ?? chosen}-agent`;
  const command = made ? `${agent} enrol --server ${server} --token ${made.token}` : '';

  return (
    <Panel title="Add a device" note="An enrolment code lets one computer join. It works once and expires after 24 hours.">
      {products.length === 0 ? (
        <Notice>Your organisation needs an active plan before devices can be added. <Link to="/">See the plans</Link>.</Notice>
      ) : (
        <form className="form" onSubmit={create}>
          {error && <Notice kind="bad">{error}</Notice>}
          <Field label="Product">
            <select value={chosen} onChange={(e) => setSlug(e.target.value)}>
              {products.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
            </select>
          </Field>
          <Button type="submit" busy={busy}>Create enrolment code</Button>
        </form>
      )}
      {made && (
        <div className="stack">
          <Notice kind="warn">Copy this now. For your security it is not shown again. It expires {fmtDate(made.expiresAt)}.</Notice>
          <p className="small">1. Install the agent from <Link to="/downloads">Downloads</Link>. 2. On that computer, run:</p>
          <p className="mono" style={{ background: 'var(--steel-wash)', padding: '.6rem .8rem', borderRadius: 6 }}>{command}</p>
          <div><Button kind="quiet" onClick={() => copyText(command)}>Copy the command</Button></div>
        </div>
      )}
    </Panel>
  );
}
