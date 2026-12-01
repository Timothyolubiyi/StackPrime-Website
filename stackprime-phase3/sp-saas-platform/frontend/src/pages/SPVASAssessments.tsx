import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';

type R = Record<string, any> & { id: string; title?: string; status?: string; createdAt?: string; assessment?: R; asset?: R; _count?: Record<string, number> };
const dt = (v?: string) => v ? new Date(v).toLocaleString() : '—';
const val = (v: unknown) => v == null || v === '' ? '—' : String(v);

export default function SPVASAssessments() {
  const { can } = useAuth();
  const read = can('assessments:read'), create = can('assessments:create'), manage = can('assessments:manage'), download = can('assessments:reports:download');
  const [items,setItems]=useState<R[]>([]),[findings,setFindings]=useState<R[]>([]),[reports,setReports]=useState<R[]>([]);
  const [selected,setSelected]=useState<R|null>(null),[tab,setTab]=useState('assessments'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [title,setTitle]=useState(''),[description,setDescription]=useState(''),[targets,setTargets]=useState(''),[exclusions,setExclusions]=useState('');
  const [refs,setRefs]=useState<Record<string,string>>({}),[confirmed,setConfirmed]=useState<Record<string,boolean>>({});

  const load=useCallback(async()=>{
    if(!read)return;
    try {
      const [a,f,r]=await Promise.all([
        api<{assessments:R[]}>('/v1/assessments'),
        api<{findings:R[]}>('/v1/assessments/findings'),
        api<{reports:R[]}>('/v1/assessments/reports')
      ]);
      setItems(a.assessments||[]);setFindings(f.findings||[]);setReports(r.reports||[]);
      if(selected){const d=await api<{assessment:R}>(`/v1/assessments/${selected.id}`);setSelected(d.assessment);}
      setError('');
    }catch(e){setError(e instanceof Error?e.message:'Unable to load assessments.');}
  },[read,selected?.id]);
  useEffect(()=>{void load();},[load]);

  const action=async(fn:()=>Promise<unknown>,ok:string)=>{
    setBusy(true);setError('');setMessage('');
    try{await fn();setMessage(ok);await load();}
    catch(e){setError(e instanceof Error?e.message:'Request failed.');}
    finally{setBusy(false);}
  };
  const createDraft=async(e:FormEvent)=>{
    e.preventDefault();
    const t=targets.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),x=exclusions.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    if(!title.trim()||!t.length){setError('Enter a title and at least one target.');return;}
    if(t.some(v=>/[*?]|^https?:\/\//i.test(v)||v==='0.0.0.0/0'||v==='::/0')){setError('Use specific hostnames, IP addresses or restricted CIDR ranges. URLs and wildcards are not permitted.');return;}
    if(new Set(t.map(v=>v.toLowerCase())).size!==t.length){setError('Duplicate targets are not permitted.');return;}
    await action(async()=>{await api('/v1/assessments',{method:'POST',body:{title:title.trim(),description:description.trim()||undefined,profile:'SAFE_DISCOVERY',scope:{targets:t,exclusions:x}}});setTitle('');setDescription('');setTargets('');setExclusions('');},'Draft created. It will not scan until explicitly authorized and queued.');
  };
  const detail=async(a:R)=>{try{const d=await api<{assessment:R}>(`/v1/assessments/${a.id}`);setSelected(d.assessment);}catch(e){setError(e instanceof Error?e.message:'Unable to load assessment.');}};
  const authorize=(a:R)=>action(async()=>{const ref=(refs[a.id]||'').trim();if(!ref||!confirmed[a.id])throw Error('Enter the authorization reference and confirm authorization.');await api(`/v1/assessments/${a.id}/authorize`,{method:'POST',body:{authorizationReference:ref,confirmAuthorization:true}});},'Authorization recorded.');
  const queue=(a:R)=>action(()=>api(`/v1/assessments/${a.id}/queue`,{method:'POST',body:{}}),'Assessment queued; the API verifies the active SP VAS entitlement.');
  const cancel=(a:R)=>action(()=>api(`/v1/assessments/${a.id}/cancel`,{method:'POST',body:{}}),'Assessment cancelled.');
  const makeReport=(a:R)=>action(()=>api(`/v1/assessments/${a.id}/reports`,{method:'POST',body:{}}),'PDF report generated.');
  const getReport=async(r:R)=>{setBusy(true);try{const d=await api<{url:string}>(`/v1/assessments/${r.assessmentId||r.assessment?.id}/reports/${r.id}/download`);if(!d.url)throw Error('Download URL missing.');window.open(d.url,'_blank','noopener,noreferrer');}catch(e){setError(e instanceof Error?e.message:'Download failed.');}finally{setBusy(false);}};
  if(!read&&!create)return <main className="page"><h1>SP VAS Assessments</h1><p>Your account does not have assessment access.</p></main>;

  return <main className="page">
    <header className="page-header"><h1>SP VAS Assessments</h1><p>Controlled SAFE_DISCOVERY assessments, findings and PDF reports.</p></header>
    {error&&<div className="notice notice-error" role="alert">{error}</div>}{message&&<div className="notice">{message}</div>}
    <nav className="sp-assessment-tabs">{[['assessments',`Assessments (${items.length})`],['findings',`Findings (${findings.length})`],['reports',`Reports (${reports.length})`]].map(([k,v])=><button key={k} className={tab===k?'button button-primary':'button'} onClick={()=>setTab(k)}>{v}</button>)}<button className="button" onClick={()=>void load()} disabled={busy}>Refresh</button></nav>
    {tab==='assessments'&&<>
      {create&&<section className="panel"><h2>Create assessment draft</h2><p>SAFE_DISCOVERY only. Draft creation does not authorize or start scanning.</p><form className="form" onSubmit={createDraft}>
        <label>Assessment title<input value={title} onChange={e=>setTitle(e.target.value)} required/></label>
        <label>Description<textarea value={description} onChange={e=>setDescription(e.target.value)} rows={2}/></label>
        <label>Targets (one hostname, IP or restricted CIDR per line)<textarea value={targets} onChange={e=>setTargets(e.target.value)} rows={4} required placeholder={'example.com\n192.0.2.10\n192.0.2.0/28'}/></label>
        <label>Excluded targets (optional)<textarea value={exclusions} onChange={e=>setExclusions(e.target.value)} rows={2}/></label>
        <button className="button button-primary" type="submit" disabled={busy}>Create draft</button>
      </form></section>}
      {selected&&<section className="panel"><h2>{selected.title||'Assessment details'}</h2><p>Status: <strong>{val(selected.status)}</strong> · Created: {dt(selected.createdAt)}</p><p>Authorization: {val(selected.authorizationReference)} · Assets: {selected._count?.assets??selected.assets?.length??0} · Findings: {selected._count?.findings??selected.findings?.length??0} · Reports: {selected._count?.reports??selected.reports?.length??0}</p>
        {selected.findings?.length>0&&<div className="table-wrap"><table><thead><tr><th>Severity</th><th>Finding</th><th>Asset</th><th>Evidence</th><th>Remediation</th></tr></thead><tbody>{selected.findings.map((f:R)=><tr key={f.id}><td>{val(f.severity)}</td><td>{val(f.title||f.name||f.summary||f.description)}</td><td>{val(f.asset?.identifier||f.asset?.hostname||f.asset?.ipAddress)}</td><td>{val(f.evidence)}</td><td>{val(f.remediation||f.recommendation)}</td></tr>)}</tbody></table></div>}
        {manage&&selected.status==='COMPLETED'&&<button className="button button-primary" onClick={()=>void makeReport(selected)} disabled={busy}>Generate PDF report</button>} <button className="button" onClick={()=>setSelected(null)}>Close</button>
      </section>}
      <section className="panel"><h2>Assessment register</h2>{!items.length?<p>No assessments yet.</p>:<div className="table-wrap"><table><thead><tr><th>Assessment</th><th>Status</th><th>Assets</th><th>Findings</th><th>Created</th><th>Actions</th></tr></thead><tbody>{items.map(a=><tr key={a.id}><td><button className="link-button" onClick={()=>void detail(a)}>{a.title||a.id}</button></td><td>{val(a.status)}</td><td>{a._count?.assets??0}</td><td>{a._count?.findings??0}</td><td>{dt(a.createdAt)}</td><td><div className="sp-assessment-actions">
        {manage&&a.status==='DRAFT'&&<><input placeholder="Authorization reference" aria-label="Authorization reference" value={refs[a.id]||''} onChange={e=>setRefs(s=>({...s,[a.id]:e.target.value}))}/><label><input type="checkbox" checked={!!confirmed[a.id]} onChange={e=>setConfirmed(s=>({...s,[a.id]:e.target.checked}))}/> I confirm authorization</label><button className="button" onClick={()=>void authorize(a)} disabled={busy}>Authorize</button></>}
        {manage&&a.status==='AUTHORIZED'&&<button className="button button-primary" onClick={()=>void queue(a)} disabled={busy}>Queue scan</button>}
        {manage&&['DRAFT','AUTHORIZED','QUEUED'].includes(a.status||'')&&<button className="button" onClick={()=>void cancel(a)} disabled={busy}>Cancel</button>}
        {manage&&a.status==='COMPLETED'&&<button className="button" onClick={()=>void makeReport(a)} disabled={busy}>Generate PDF</button>}
      </div></td></tr>)}</tbody></table></div>}</section>
    </>}
    {tab==='findings'&&<section className="panel"><h2>Assessment findings</h2>{!findings.length?<p>No findings recorded yet.</p>:<div className="table-wrap"><table><thead><tr><th>Severity</th><th>Finding</th><th>Assessment</th><th>Asset</th><th>CVSS</th><th>Evidence</th><th>Remediation</th></tr></thead><tbody>{findings.map(f=><tr key={f.id}><td>{val(f.severity)}</td><td>{val(f.title||f.name||f.summary||f.description)}</td><td>{val(f.assessment?.title)}</td><td>{val(f.asset?.identifier||f.asset?.hostname||f.asset?.ipAddress)}</td><td>{val(f.cvssScore??f.cvss)}</td><td>{val(f.evidence)}</td><td>{val(f.remediation||f.recommendation)}</td></tr>)}</tbody></table></div>}</section>}
    {tab==='reports'&&<section className="panel"><h2>PDF reports</h2>{!reports.length?<p>No reports generated yet.</p>:<div className="table-wrap"><table><thead><tr><th>Report</th><th>Assessment</th><th>Created</th><th>Size</th><th>Action</th></tr></thead><tbody>{reports.map(r=><tr key={r.id}><td>{val(r.filename||'Assessment report')}</td><td>{val(r.assessment?.title)}</td><td>{dt(r.createdAt)}</td><td>{r.sizeBytes?`${(r.sizeBytes/1024).toFixed(1)} KB`:'—'}</td><td>{download&&<button className="button" onClick={()=>void getReport(r)} disabled={busy}>Download PDF</button>}</td></tr>)}</tbody></table></div>}</section>}
  </main>;
}

