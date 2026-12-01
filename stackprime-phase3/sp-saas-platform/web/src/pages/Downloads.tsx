import { api } from '../api';
import { useAuth } from '../auth';
import { ARCH_LABEL, PLATFORM_LABEL, bytes, copyText, fmtDate, isSafeDownloadUrl } from '../format';
import type { DownloadFile, DownloadProduct } from '../types';
import { Button, Empty, Loaded, Notice, Page, Panel, useAction, useLoad } from '../ui';

export function Downloads() {
  const { can } = useAuth();
  const list = useLoad(() => api<{ products: DownloadProduct[] }>('/v1/downloads'), []);
  if (!can('downloads:create')) {
    return (
      <Page title="Downloads">
        <Notice>Your role does not include downloading software. Ask an owner or IT admin of your organisation.</Notice>
      </Page>
    );
  }
  return (
    <Page title="Downloads" intro="Installers for the products your plan includes. Links work for five minutes and are made fresh each time you click.">
      <Loaded state={list}>
        {({ products }) =>
          products.length === 0 ? (
            <Empty title="Nothing to download yet">Installers appear here once your plan includes a published release. <a href="/">Browse plans</a></Empty>
          ) : (
            <>
              {products.map((p) => <ProductDownloads key={p.slug} product={p} />)}
              <Panel title="Check that a file arrived intact">
                <p>Each file has a SHA-256 checksum. After downloading, compare it with the value shown here.</p>
                <p className="small"><strong>Windows (PowerShell):</strong> <span className="mono">Get-FileHash .\filename -Algorithm SHA256</span></p>
                <p className="small"><strong>macOS or Linux:</strong> <span className="mono">shasum -a 256 filename</span></p>
              </Panel>
            </>
          )
        }
      </Loaded>
    </Page>
  );
}

function ProductDownloads({ product }: { product: DownloadProduct }) {
  const [latest, ...older] = product.versions;
  return (
    <Panel title={product.name}>
      {!latest ? (
        <Empty title="No release has been published yet" />
      ) : (
        <>
          <Version version={latest} label="Latest" />
          {older.map((v) => (
            <details key={v.version}>
              <summary>Version {v.version}, {fmtDate(v.publishedAt)}</summary>
              <Version version={v} />
            </details>
          ))}
        </>
      )}
    </Panel>
  );
}

function Version({ version, label }: { version: DownloadProduct['versions'][number]; label?: string }) {
  const { busy, error, run } = useAction();

  async function download(f: DownloadFile) {
    const r = await run(() => api<{ url: string }>('/v1/downloads', { method: 'POST', body: { artifactId: f.id } }));
    if (r && isSafeDownloadUrl(r.url)) window.location.assign(r.url);
  }

  return (
    <div className="stack">
      <h3>Version {version.version}{label && <span className="muted"> ({label.toLowerCase()})</span>}</h3>
      {version.changelog && <p className="muted">{version.changelog}</p>}
      {error && <Notice kind="bad">{error}</Notice>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>For</th><th>File</th><th className="num">Size</th><th>SHA-256</th><th /></tr></thead>
          <tbody>
            {version.files.map((f) => (
              <tr key={f.id}>
                <td>{PLATFORM_LABEL[f.platform] ?? f.platform}<div className="small muted">{ARCH_LABEL[f.arch] ?? f.arch}</div></td>
                <td className="mono">{f.filename}</td>
                <td className="num">{bytes(f.sizeBytes)}</td>
                <td>
                  <span className="mono small">{f.sha256.slice(0, 16)}…</span>{' '}
                  <Button small kind="quiet" onClick={() => copyText(f.sha256)}>Copy</Button>
                </td>
                <td><Button small busy={busy} onClick={() => download(f)}>Download</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
