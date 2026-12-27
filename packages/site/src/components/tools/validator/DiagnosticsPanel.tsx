import { useEffect, useRef, useState } from 'react';
import type {
  InspectionDiagnostic,
  InspectionResult,
  JsonLocation,
} from '../../../lib/inspection-engine.ts';
import { copyTextToClipboard, safeHttpUrl, type CopyStatus } from './types.ts';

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
        <>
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
                <dd>
                  <span className="vi-mono">{summary.identity}</span>{' '}
                  <span className="vi-inline-tag">
                    {summary.identitySource === 'explicit-id' ? 'explicit id' : 'fallback from url'}
                  </span>
                </dd>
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
                <dt>Publisher</dt>
                <dd>
                  {summary.publisher ? (
                    <>
                      <span>{summary.publisher.name}</span>
                      {summary.publisher.url && (() => {
                        const publisherHref = safeHttpUrl(summary.publisher.url);
                        return publisherHref ? (
                          <span className="vi-summary-note">
                            <a href={publisherHref} rel="noopener noreferrer">
                              {summary.publisher.url}
                            </a>
                          </span>
                        ) : (
                          <span className="vi-summary-note vi-mono">{summary.publisher.url}</span>
                        );
                      })()}
                      {summary.publisher.name !== summary.organizerName && (
                        <span className="vi-summary-note">
                          Differs from organizer name.
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="vi-muted-text">Not declared</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Updated at</dt>
                <dd>
                  <span className="vi-mono">{summary.updatedAt}</span>
                  <span className="vi-summary-note">
                    Timestamp declared by the document publisher.
                  </span>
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
              {summary.sameAs.length > 0 && (
                <div className="vi-summary-wide">
                  <dt>same_as</dt>
                  <dd>
                    <ul className="vi-detail-list">
                      {summary.sameAs.map((entry, idx) => {
                        const href = safeHttpUrl(entry);
                        return (
                          <li key={`same-as-${idx}`}>
                            {href ? (
                              <a href={href} rel="noopener noreferrer" className="vi-mono">
                                {entry}
                              </a>
                            ) : (
                              <span className="vi-mono">{entry}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <span className="vi-summary-note">
                      Duplicate-listing URL hints. They do not transfer identity or authority.
                    </span>
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {summary.provenanceDisclosure && (
            <section className="vi-block" aria-labelledby="vi-provenance-heading">
              <h3 id="vi-provenance-heading" className="vi-subheading">
                Self-declared provenance
              </h3>
              <p className="vi-hint">
                <code>openajang:provenance-unstable</code> is self-asserted by the serving publisher and does not verify source linkage or organizer identity.
              </p>
              {summary.provenanceDisclosure.malformed ? (
                <p className="vi-provenance-ignored">
                  The <code>openajang:provenance-unstable</code> value is malformed and ignored. The core document remains valid per SPEC §9.1.
                </p>
              ) : (
                <dl className="vi-summary-grid">
                  {summary.provenanceDisclosure.method && (
                    <div>
                      <dt>Method</dt>
                      <dd className="vi-mono">{summary.provenanceDisclosure.method}</dd>
                    </div>
                  )}
                  {summary.provenanceDisclosure.convertedBy && (
                    <div>
                      <dt>Converted by</dt>
                      <dd>{summary.provenanceDisclosure.convertedBy}</dd>
                    </div>
                  )}
                  {summary.provenanceDisclosure.conflictedFields.length > 0 && (
                    <div className="vi-summary-wide">
                      <dt>Conflicted fields</dt>
                      <dd>
                        <ul className="vi-field-list">
                          {summary.provenanceDisclosure.conflictedFields.map((field) => (
                            <li key={field}>
                              <code>{field}</code>
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </div>
                  )}
                  {summary.provenanceDisclosure.sources.length > 0 && (
                    <div className="vi-summary-wide">
                      <dt>Sources</dt>
                      <dd>
                        <ul className="vi-detail-list">
                          {summary.provenanceDisclosure.sources.map((source, idx) => {
                            const sourceHref = safeHttpUrl(source.url);
                            return (
                              <li key={`prov-source-${idx}`}>
                                {sourceHref ? (
                                  <a href={sourceHref} rel="noopener noreferrer" className="vi-mono">
                                    {source.url}
                                  </a>
                                ) : (
                                  <span className="vi-mono">{source.url}</span>
                                )}
                                {(source.role || source.format || source.upstreamModifiedAt) && (
                                  <span className="vi-source-meta">
                                    {source.role && <span>role: {source.role}</span>}
                                    {source.format && <span>format: {source.format}</span>}
                                    {source.upstreamModifiedAt && (
                                      <span className="vi-mono">
                                        upstream_modified_at: {source.upstreamModifiedAt}
                                      </span>
                                    )}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </dd>
                    </div>
                  )}
                  {summary.provenanceDisclosure.note && (
                    <div className="vi-summary-wide">
                      <dt>Note</dt>
                      <dd>{summary.provenanceDisclosure.note}</dd>
                    </div>
                  )}
                </dl>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
