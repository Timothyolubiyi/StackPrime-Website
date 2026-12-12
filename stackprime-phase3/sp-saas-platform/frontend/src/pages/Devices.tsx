import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';

type Product = { slug: string; name: string };
type Usage = { product: Product; active: number; limit: number | null };
type Device = {
  id: string;
  hostname: string;
  product: Product;
  platform: string;
  arch: string;
  agentVersion: string;
  status: string;
  online: boolean;
  lastSeenAt: string | null;
};
type DeviceData = { usage: Usage[]; devices: Device[] };
type Enrolment = { token: string; expiresAt: string; product: string };

const platformNames: Record<string, string> = {
  WINDOWS: 'Windows', LINUX: 'Linux', DARWIN: 'macOS',
};

function dateTime(value: string | null) {
  if (!value) return 'Never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function Devices() {
  const { me, can } = useAuth();
  const [data, setData] = useState<DeviceData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [product, setProduct] = useState('');
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);

  const manage = can('devices:manage');

  async function load() {
    try {
      setError('');
      const result = await api<DeviceData>('/v1/devices');
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load devices.');
    }
  }

  useEffect(() => { void load(); }, []);

  async function createEnrolment(event: FormEvent) {
    event.preventDefault();
    if (!product) return;
    setBusy(true);
    setError('');
    setEnrolment(null);
    try {
      const result = await api<Enrolment>('/v1/devices/enrol-tokens', {
        method: 'POST',
        body: { productSlug: product },
      });
      setEnrolment(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create enrolment code.');
    } finally {
      setBusy(false);
    }
  }

  async function removeDevice(device: Device) {
    if (!window.confirm(
      `Remove ${device.hostname}? The agent on it will stop working.`
    )) return;
    setBusy(true);
    setError('');
    try {
      await api(`/v1/devices/${device.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove device.');
    } finally {
      setBusy(false);
    }
  }

  if (!me?.org) {
    return (
      <section className="page">
        <h1>Devices</h1>
        <p>Devices belong to an organisation.</p>
        <Link to="/organisation">Create or join an organisation</Link> to register devices.
      </section>
    );
  }

  const selectedProduct = product || data?.usage[0]?.product.slug || '';
  const agentName = enrolment?.product === 'sp-vas'
    ? 'spvas-agent'
    : enrolment?.product === 'sp-fast'
      ? 'spfast-agent'
      : `${enrolment?.product ?? selectedProduct}-agent`;
  const command = enrolment
    ? `${agentName} enrol --server ${window.location.origin} --token ${enrolment.token}`
    : '';

  return (
    <section className="page">
      <header className="page-head">
        <h1>Devices</h1>
        <p>Computers running StackPrime agents for your organisation.</p>
      </header>

      {error && <div className="notice notice-bad" role="alert">{error}</div>}

      <section className="panel">
        <h2>Places in use</h2>
        {!data ? <p>Loading device usage…</p> : data.usage.length === 0
          ? <p>No active product device allowances were returned.</p>
          : <div className="table-wrap"><table>
              <thead><tr><th>Product</th><th>In use</th><th>Allowed</th></tr></thead>
              <tbody>{data.usage.map(item => (
                <tr key={item.product.slug}>
                  <td>{item.product.name}</td>
                  <td>{item.active}</td>
                  <td>{item.limit === null ? 'Unlimited' : item.limit}</td>
                </tr>
              ))}</tbody>
            </table></div>}
      </section>

      <section className="panel">
        <h2>Registered devices</h2>
        {!data ? <p>Loading registered devices…</p>
          : data.devices.length === 0
            ? <p>No devices are registered yet.</p>
            : <div className="table-wrap"><table>
                <thead><tr>
                  <th>Computer</th><th>Product</th><th>System</th>
                  <th>Agent</th><th>Status</th><th>Last seen</th>
                  {manage && <th>Action</th>}
                </tr></thead>
                <tbody>{data.devices.map(device => (
                  <tr key={device.id}>
                    <td>{device.hostname}</td>
                    <td>{device.product.name}</td>
                    <td>{platformNames[device.platform] ?? device.platform} {device.arch}</td>
                    <td>{device.agentVersion}</td>
                    <td>{device.status.toLowerCase() === 'revoked'
                      ? 'Removed'
                      : device.online ? 'Online' : 'Offline'}</td>
                    <td>{dateTime(device.lastSeenAt)}</td>
                    {manage && <td>
                      {device.status.toLowerCase() === 'active' &&
                        <button className="btn btn-danger btn-small"
                          disabled={busy} onClick={() => void removeDevice(device)}>
                          Remove
                        </button>}
                    </td>}
                  </tr>
                ))}</tbody>
              </table></div>}
      </section>

      {manage && <section className="panel">
        <h2>Add a device</h2>
        <p>An enrolment code can be used once and expires after 24 hours.</p>
        {!data ? <p>Loading available products…</p>
          : data.usage.length === 0
            ? <p>Your organisation needs an active product plan before adding devices.</p>
            : <form className="form" onSubmit={createEnrolment}>
                <label htmlFor="device-product">Product</label>
                <select id="device-product" value={selectedProduct}
                  onChange={event => setProduct(event.target.value)}>
                  {data.usage.map(item => (
                    <option key={item.product.slug} value={item.product.slug}>
                      {item.product.name}
                    </option>
                  ))}
                </select>
                <button className="btn btn-primary" type="submit"
                  disabled={busy || !selectedProduct}>
                  {busy ? 'Please wait…' : 'Create enrolment code'}
                </button>
              </form>}
        {enrolment && <div className="stack">
          <p role="status">Copy this command now. The enrolment code expires {dateTime(enrolment.expiresAt)}.</p>
          <pre className="mono">{command}</pre>
          <button className="btn btn-quiet" type="button"
            onClick={() => void navigator.clipboard.writeText(command)}>
            Copy command
          </button>
        </div>}
      </section>}

      <button className="btn btn-quiet" type="button"
        disabled={!data} onClick={() => void load()}>
        Refresh devices
      </button>
    </section>
  );
}
