'use client';

import { useState } from 'react';
import type { GuideCitation, GuidePrinciple, LabelingGuide, ReasoningMode } from '../../src/pipeline/guide.ts';

function citeLabel(cites: GuideCitation[]): string {
  return cites.map((c) => c.regionId ? `${c.batch}/${c.site} region ${c.regionId}` : `${c.batch}/${c.site}`).join('; ');
}

export function GuideEditor({ initial }: { initial: LabelingGuide }) {
  const [guide, setGuide] = useState(initial);
  const [principles, setPrinciples] = useState<GuidePrinciple[]>(initial.draft.principles);
  const [hint, setHint] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, setPending] = useState(false);

  const post = async (body: { action: string; reasoning?: ReasoningMode; principles?: GuidePrinciple[] }) => {
    setPending(true);
    setErrors([]);
    setHint('');
    try {
      const res = await fetch('/api/guide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json() as { errors?: string[]; guide?: LabelingGuide };
      setErrors(data.errors ?? []);
      if (data.guide) {
        setGuide(data.guide);
        if (body.action !== 'set-reasoning') setPrinciples(data.guide.draft.principles);
        setHint(data.errors?.length ? '' : 'Saved.');
      }
    } catch (e) {
      setErrors([(e as Error).message]);
    } finally {
      setPending(false);
    }
  };

  const approved = guide.approved;
  return (
    <section className="panel" aria-labelledby="guide-h" data-live-hold>
      <div className="page-head">
        <div>
          <h1 id="guide-h">Labeling guide</h1>
          <p className="muted small measure">Short principles for how to judge a region. Every rater reads the approved version on every site. A hand label is where a principle came from.</p>
        </div>
      </div>
      <fieldset className="guide-switch">
        <legend>Reasoning</legend>
        <label className="small">
          <input type="radio" name="reasoning" value="optional" checked={guide.reasoning === 'optional'} disabled={pending} onChange={() => void post({ action: 'set-reasoning', reasoning: 'optional' satisfies ReasoningMode })} />
          Optional. A blank reason is inferred from the drawing and stored as inferred.
        </label>
        <label className="small">
          <input type="radio" name="reasoning" value="required" checked={guide.reasoning === 'required'} disabled={pending} onChange={() => void post({ action: 'set-reasoning', reasoning: 'required' satisfies ReasoningMode })} />
          Required on every region.
        </label>
      </fieldset>
      <p className="small">{approved ? `Raters read version ${approved.version}.` : 'Nothing is approved yet, so raters do not read a guide.'} Draft version {guide.draft.version}.</p>
      {principles.length ? (
        <ol className="guide-list">
          {principles.map((p, i) => (
            <li key={p.id}>
              <label className="small">Principle {i + 1}
                <textarea aria-label={`Principle ${p.id}`} rows={3} value={p.text} onChange={(e) => {
                  const text = e.target.value;
                  setPrinciples((rows) => rows.map((row) => row.id === p.id ? { ...row, text } : row));
                }} />
              </label>
              <p className="small muted">{citeLabel(p.cites) || 'No hand label cited.'}</p>
            </li>
          ))}
        </ol>
      ) : <p className="muted">Rebuild from hand labels to draft principles. Each note, and each region with a layout, purpose, or reason, becomes one.</p>}
      <div className="manual-tools">
        <button type="button" className="btn" disabled={pending} onClick={() => void post({ action: 'rebuild' })}>Rebuild from hand labels</button>
        <button type="button" className="btn" disabled={pending} onClick={() => void post({ action: 'save-draft', principles })}>Save draft</button>
        <button type="button" className="btn primary" disabled={pending || !principles.length} onClick={() => void post({ action: 'approve', principles })}>Approve</button>
      </div>
      {hint ? <p className="small">{hint}</p> : null}
      {errors.length ? <ul className="err">{errors.map((e) => <li key={e}>{e}</li>)}</ul> : null}
      {approved ? (
        <div>
          <h2>Approved</h2>
          <ol>
            {approved.principles.map((p) => <li key={p.id}>{p.text} <span className="small muted">{citeLabel(p.cites)}</span></li>)}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
