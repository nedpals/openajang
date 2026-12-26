import { useEffect, useRef, useState } from 'react';
import type {
  InspectionDiagnostic,
  InspectionResult,
  JsonLocation,
} from '../../../lib/inspection-engine.ts';
import { copyTextToClipboard, type CopyStatus } from './types.ts';

interface DiagnosticsPanelProps {
  result: InspectionResult;
  onLocate: (location: JsonLocation) => void;
}

function DiagnosticTable({
  caption,
  items,
  onLocate,
  tone,
}: {
  caption: string;
  items: InspectionDiagnostic[];
  onLocate: (location: JsonLocation) => void;
  tone: 'error' | 'warning';
}) {
  return (
    <>
      <p className="vi-overflow-hint">
        Scroll horizontally to see specification links.
      </p>
      <div
        className="vi-table-scroll"
        tabIndex={0}
        role="region"
        aria-label={`${caption}; scroll horizontally on small screens`}
      >
        <table className={`vi-diag-table vi-diag-table--${tone}`}>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Location</th>
              <th scope="col">Problem</th>
              <th scope="col">Specification</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => {
              const pathLabel = item.path || '(document)';
              return (
                <tr key={`${tone}-${item.code}-${item.path}-${idx}`}>
                  <th scope="row">
                    {item.location ? (
                      <button
                        type="button"
                        className="vi-locate-btn"
                        title={`Jump to line ${item.location.line}, column ${item.location.column}`}
                        onClick={() => onLocate(item.location!)}
                      >
                        <code>{pathLabel}</code>
                        <span className="vi-locate-pos">
                          {item.location.line}:{item.location.column}
                        </span>
                      </button>
                    ) : (
                      <code>{pathLabel}</code>
                    )}
                  </th>
                  <td>
                    <p>{item.message}</p>
                    <small>Rule: {item.code}</small>
                  </td>
                  <td>
                    <a href={`/spec/#${item.specRef.anchor}`}>
                      {item.specRef.label}
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function DiagnosticsPanel({ result, onLocate }: DiagnosticsPanelProps) {
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopyNormalized = async () => {
    if (!result.normalizedJson) return;
    const ok = await copyTextToClipboard(result.normalizedJson);
    setCopyStatus(ok ? 'copied' : 'failed');
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopyStatus('idle'), 1800);
  };

  if (result.state === 'empty') {
    return (
      <p className="vi-empty-note">
        Paste JSON, open a local file, choose an example, or load a public URL to inspect diagnostics.
      </p>
    );
  }

  const errorCaption =
    result.totalDiagnostics > result.diagnostics.length
      ? `Showing the first ${result.diagnostics.length} of ${result.totalDiagnostics} reported problems. Fix these and validate again.`
      : 'Reported problems';

  const summary = result.summary;

  return (
    <div className="vi-diagnostics-panel">
      {result.diagnostics.length > 0 && (
        <section className="vi-block" aria-label="Validation errors">
          <DiagnosticTable
            caption={errorCaption}
            items={result.diagnostics}
            onLocate={onLocate}
            tone="error"
          />
        </section>
      )}

      {result.warnings.length > 0 && (
        <section className="vi-block" aria-labelledby="vi-warnings-heading">
          <h3 id="vi-warnings-heading" className="vi-subheading">
            Consumer warnings ({result.warnings.length})
          </h3>
          <p className="vi-hint">
            <code>validateForConsumer</code> normalized these optional-field slips before running strict checks.
          </p>
          <DiagnosticTable
            caption="Normalized optional-field warnings"
            items={result.warnings}
            onLocate={onLocate}
            tone="warning"
          />
          {result.normalizedJson && (
            <details className="vi-normalized-block">
              <summary>Normalized JSON</summary>
              <div className="vi-normalized-actions">
                <button
                  type="button"
                  className="vi-btn-flat"
                  onClick={handleCopyNormalized}
                >
                  {copyStatus === 'copied'
                    ? 'Copied'
                    : copyStatus === 'failed'
                      ? 'Copy failed'
                      : 'Copy normalized JSON'}
                </button>
              </div>
              <pre className="vi-code-block">
                <code>{result.normalizedJson}</code>
              </pre>
            </details>
          )}
        </section>
      )}

      {result.state === 'valid' && summary && (
        <section className="vi-block" aria-labelledby="vi-summary-heading">
          <h3 id="vi-summary-heading" className="vi-subheading">
            Document summary
          </h3>
          <dl className="vi-summary-grid">
            <div>
              <dt>Event</dt>
              <dd>{summary.title}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{summary.status}</dd>
            </div>
            <div>
              <dt>Starts</dt>
              <dd className="vi-mono">{summary.startsAt}</dd>
            </div>
            <div>
              <dt>Event identity</dt>
              <dd className="vi-mono">{summary.identity}</dd>
            </div>
            <div>
              <dt>Organizer</dt>
              <dd>
                {summary.organizerName}
                {summary.coOrganizers.length > 0
                  ? ` (with ${summary.coOrganizers.join(', ')})`
                  : ''}
              </dd>
            </div>
            <div>
              <dt>Attendance mode</dt>
              <dd>{summary.locationType}</dd>
            </div>
            {summary.timeZone && (
              <div>
                <dt>Time zone</dt>
                <dd className="vi-mono">{summary.timeZone}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
    </div>
  );
}
