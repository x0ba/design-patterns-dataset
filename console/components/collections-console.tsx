'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JobKind, JobRecord, JobStatus } from '../../src/dispatch/types.ts';

const STATUS_LABEL: Record<JobStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

interface KindRow {
  kind: JobKind;
  label: string;
  pipeline: string;
  description: string;
  needsBatch: boolean;
}

export function CollectionsConsole() {
  const [kinds, setKinds] = useState<KindRow[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [kind, setKind] = useState<JobKind>('label');
  const [batch, setBatch] = useState('scratch-console');
  const [concurrency, setConcurrency] = useState('2');
  const [only, setOnly] = useState('');
  const [sites, setSites] = useState('sites/dry-run.yaml');
  const [raters, setRaters] = useState('config/raters.dry-run.yaml');
  const [captureOnly, setCaptureOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [log, setLog] = useState('');
  const [error, setError] = useState('');

  const refreshJobs = useCallback(async () => {
    const r = await fetch('/api/control/jobs');
    const data = (await r.json()) as { jobs: JobRecord[] };
    setJobs(data.jobs ?? []);
  }, []);

  useEffect(() => {
    void fetch('/api/control/catalog').then((r) => r.json()).then((d: { kinds: KindRow[] }) => {
      setKinds(d.kinds ?? []);
    });
    void refreshJobs();
  }, [refreshJobs]);

  useEffect(() => {
    const es = new EventSource('/api/events');
    es.addEventListener('jobs', (e) => {
      const { jobs: list } = JSON.parse((e as MessageEvent).data) as { jobs: JobRecord[] };
      setJobs(list ?? []);
    });
    es.addEventListener('job', (e) => {
      const change = JSON.parse((e as MessageEvent).data) as { type: string; job?: JobRecord; id?: string; chunk?: string };
      if (change.type === 'job' && change.job) {
        setJobs((prev) => {
          const i = prev.findIndex((j) => j.id === change.job!.id);
          if (i < 0) return [change.job!, ...prev];
          const next = [...prev];
          next[i] = change.job!;
          return next;
        });
      }
      if (change.type === 'log' && change.id && change.id === selected) {
        setLog((prev) => prev + change.chunk);
      }
    });
    return () => es.close();
  }, [selected]);

  const selectedJob = useMemo(() => jobs.find((j) => j.id === selected), [jobs, selected]);

  useEffect(() => {
    if (!selected) { setLog(''); return; }
    void fetch(`/api/control/jobs/${selected}`).then((r) => r.json()).then((d: { log?: string }) => {
      setLog(d.log ?? '');
    });
  }, [selected]);

  const meta = kinds.find((k) => k.kind === kind);

  async function startJob(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const options: Record<string, string | boolean> = {};
      if (concurrency) options.concurrency = concurrency;
      if (only.trim()) options.only = only.trim();
      if (kind === 'label') {
        if (sites.trim()) options.sites = sites.trim();
        if (raters.trim()) options.raters = raters.trim();
        if (captureOnly) options.captureOnly = true;
      }
      if (kind === 'site-variety' && sites.trim()) options.sites = sites.trim();

      const body: { kind: JobKind; batch?: string; options?: Record<string, string | boolean> } = { kind, options };
      if (meta?.needsBatch) body.batch = batch.trim();

      const r = await fetch('/api/control/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? r.statusText);
      setSelected(data.job.id);
      await refreshJobs();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    setBusy(true);
    try {
      await fetch(`/api/control/jobs/${id}/cancel`, { method: 'POST' });
      await refreshJobs();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="collections layout-split">
      <section className="panel">
        <header className="panel-head">
          <h1>Collections</h1>
          <p>Start and monitor pipeline runs. The same commands work from <code className="mono">node scripts/…</code>.</p>
        </header>
        <form className="collections-form" onSubmit={startJob}>
          <label>
            Step
            <select value={kind} onChange={(e) => setKind(e.target.value as JobKind)} required>
              {kinds.map((k) => (
                <option key={k.kind} value={k.kind}>{k.label} ({k.pipeline})</option>
              ))}
            </select>
          </label>
          {meta?.needsBatch ? (
            <label>
              Batch name
              <input value={batch} onChange={(e) => setBatch(e.target.value)} required pattern="[a-zA-Z0-9._-]+" />
            </label>
          ) : null}
          {(kind === 'label' || kind === 'generate' || kind === 'prepare-repos') ? (
            <label>
              Concurrency
              <input value={concurrency} onChange={(e) => setConcurrency(e.target.value)} inputMode="numeric" />
            </label>
          ) : null}
          {(kind === 'label' || kind === 'generate' || kind === 'prepare-repos') ? (
            <label>
              Only slugs (optional)
              <input value={only} onChange={(e) => setOnly(e.target.value)} placeholder="slug-a,slug-b" />
            </label>
          ) : null}
          {kind === 'label' ? (
            <>
              <label>
                Sites file
                <input value={sites} onChange={(e) => setSites(e.target.value)} />
              </label>
              <label>
                Raters config
                <input value={raters} onChange={(e) => setRaters(e.target.value)} />
              </label>
              <label className="check">
                <input type="checkbox" checked={captureOnly} onChange={(e) => setCaptureOnly(e.target.checked)} />
                Capture only (no model calls)
              </label>
            </>
          ) : null}
          {kind === 'site-variety' ? (
            <label>
              Sites file
              <input value={sites} onChange={(e) => setSites(e.target.value)} required />
            </label>
          ) : null}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <button type="submit" className="btn primary" disabled={busy}>Start</button>
        </form>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Runs</h2>
          <p className="muted">Everyone on this console sees the same live list.</p>
        </header>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Status</th>
                <th>Step</th>
                <th>Batch</th>
                <th>Started</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {jobs.length ? jobs.map((j) => (
                <tr key={j.id} data-selected={j.id === selected || undefined}>
                  <td><span className={`job-status status-${j.status}`}>{STATUS_LABEL[j.status]}</span></td>
                  <td className="mono">{j.kind}</td>
                  <td>{j.batch ?? '—'}</td>
                  <td className="mono faint">{j.startedAt ?? j.createdAt}</td>
                  <td className="row-actions">
                    <button type="button" className="btn ghost" onClick={() => setSelected(j.id)}>Log</button>
                    {j.status === 'queued' || j.status === 'running' ? (
                      <button type="button" className="btn ghost" disabled={busy} onClick={() => void cancel(j.id)}>Stop</button>
                    ) : null}
                  </td>
                </tr>
              )) : (
                <tr><td colSpan={5} className="muted">No runs yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {selectedJob ? (
          <div className="log-panel">
            <h3 className="mono">{selectedJob.kind}{selectedJob.batch ? ` · ${selectedJob.batch}` : ''}</h3>
            <pre className="log-view" aria-live="polite">{log || '(no output yet)'}</pre>
          </div>
        ) : null}
      </section>
    </div>
  );
}