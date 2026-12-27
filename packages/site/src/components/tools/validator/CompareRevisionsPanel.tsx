import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react';
import type { OpenAjangEvent } from '@openajang/core';
import { MAX_DOCUMENT_BYTES } from '../../../lib/document-loader.ts';
import {
  compareInspectedRevisions,
  type InspectionMode,
  type RevisionComparisonResult,
} from '../../../lib/inspection-engine.ts';
import { countLines, formatBytes, modeLabel, safeHttpUrl } from './types.ts';

interface CompareRevisionsPanelProps {
  event: OpenAjangEvent | undefined;
  mode: InspectionMode;
  resetToken?: number;
}

type BannerState =
  | 'empty'
  | 'invalid'
  | 'error'
  | 'mismatch'
  | 'warning'
  | 'unchanged'
  | 'changed';

function bannerStateForResult(result: RevisionComparisonResult): BannerState {
  if (result.state !== 'compared') {
    return result.state;
  }
  if (!result.comparison) {
    return 'error';
  }
  if (!result.comparison.sameId) return 'mismatch';
  if (result.comparison.staleUpdatedAt) return 'warning';
  if (!result.comparison.changed) return 'unchanged';
  return 'changed';
}

export default function CompareRevisionsPanel({
  event,
  mode,
  resetToken = 0,
}: CompareRevisionsPanelProps) {
  const [candidateText, setCandidateText] = useState('');
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (resetToken === 0) return;
    setCandidateText('');
    setHasSubmitted(false);
    setFileError(null);
  }, [resetToken]);

  const lines = useMemo(() => countLines(candidateText), [candidateText]);
  const bytes = useMemo(() => formatBytes(candidateText), [candidateText]);

  const result = useMemo(() => {
    if (!event || !hasSubmitted) return null;
    return compareInspectedRevisions(event, candidateText, { mode });
  }, [event, candidateText, mode, hasSubmitted]);

  if (!event) {
    return (
      <div className="vi-unavailable">
        <p>Revision comparison is available after the document passes validation.</p>
        <p className="vi-hint">
          Fix any errors in Diagnostics, or switch to Resilient (Consumer) mode to check whether optional-field normalization lets the event pass.
        </p>
      </div>
    );
  }

  const handleSubmit = (submitEvent: SyntheticEvent<HTMLFormElement>) => {
    submitEvent.preventDefault();
    setFileError(null);
    setHasSubmitted(true);
    if (!candidateText.trim()) {
      textareaRef.current?.focus();
    }
  };

  const handleTextChange = (changeEvent: ChangeEvent<HTMLTextAreaElement>) => {
    setFileError(null);
    setCandidateText(changeEvent.target.value);
    if (hasSubmitted) {
      setHasSubmitted(false);
    }
  };

  const handleKeyDown = (keyEvent: KeyboardEvent<HTMLTextAreaElement>) => {
    if (keyEvent.key === 'Enter' && (keyEvent.ctrlKey || keyEvent.metaKey)) {
      keyEvent.preventDefault();
      setFileError(null);
      setHasSubmitted(true);
    }
  };

  const handleFileChange = async (changeEvent: ChangeEvent<HTMLInputElement>) => {
    const file = changeEvent.target.files?.[0];
    changeEvent.target.value = '';
    if (!file) return;
    setFileError(null);

    if (file.size > MAX_DOCUMENT_BYTES) {
      setFileError(
        'File not opened: this browser tool has a 1 MiB limit. Your current candidate text has been kept.',
      );
      return;
    }

    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      setCandidateText(text);
      setHasSubmitted(true);
    } catch {
      setFileError(
        'Could not open this file as UTF-8 JSON. Your current candidate text has been kept.',
      );
    }
  };

  const handleClear = () => {
    setFileError(null);
    setCandidateText('');
    setHasSubmitted(false);
  };

  const bannerState = result ? bannerStateForResult(result) : null;
  const comparison = result?.comparison;

  return (
    <div className="vi-compare-panel">
      <form className="vi-compare-form" onSubmit={handleSubmit}>
        <div className="vi-input-heading">
          <label htmlFor="vi-compare-input">Candidate or next revision JSON</label>
          <span className="vi-input-meta">
            {lines} {lines === 1 ? 'line' : 'lines'} · {bytes.toLocaleString('en-US')} bytes
          </span>
        </div>
        <textarea
          ref={textareaRef}
          id="vi-compare-input"
          className="vi-compare-textarea"
          rows={9}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-describedby="vi-compare-help"
          placeholder="Paste another OpenAjang event document to compare against the validated event."
          value={candidateText}
          onChange={handleTextChange}
          onKeyDown={handleKeyDown}
        />
        {fileError && (
          <p className="vi-inline-error" role="alert">
            {fileError}
          </p>
        )}
        <p id="vi-compare-help" className="vi-hint">
          Uses the active {modeLabel(mode)} mode. Press Ctrl+Enter (Cmd+Enter on Mac) to compare.
        </p>
        <div className="vi-actions">
          <button type="submit">Compare revisions</button>
          <button
            type="button"
            className="secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            Open candidate file
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json,application/vnd.openajang+json"
            onChange={(e) => void handleFileChange(e)}
            hidden
          />
          <button
            type="button"
            className="secondary"
            onClick={handleClear}
            disabled={!candidateText && !hasSubmitted && !fileError}
          >
            Clear candidate
          </button>
        </div>
      </form>

      <div className="vi-compare-output">
        {!result && (
          <p className="vi-empty-note">
            {candidateText.trim()
              ? 'Candidate text changed. Run Compare revisions to evaluate it against the current event.'
              : 'Paste or open a second event document to check identity continuity, updated_at ordering, and changed fields.'}
          </p>
        )}

        {result && bannerState && (
          <section className="vi-block" aria-labelledby="vi-compare-result-heading">
            <h3 id="vi-compare-result-heading" className="vi-subheading">
              Comparison result
            </h3>

            <div
              className="vi-compare-banner"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-state={bannerState}
            >
              <p className="vi-compare-message">{result.message}</p>
              {result.guidance && (
                <p className="vi-compare-guidance">{result.guidance}</p>
              )}
            </div>

            {result.diagnostics.length > 0 && (
              <ul className="vi-compare-diag-list" aria-label="Candidate validation errors">
                {result.diagnostics.map((item, idx) => (
                  <li key={`cmp-err-${item.code}-${item.path}-${idx}`}>
                    <code>{item.path || '(document)'}</code>: {item.message}{' '}
                    <span className="vi-muted-text">({item.code})</span>{' '}
                    <a href={`/spec/#${item.specRef.anchor}`}>{item.specRef.label}</a>
                  </li>
                ))}
              </ul>
            )}

            {result.state === 'compared' && comparison && (
              <dl className="vi-summary-grid vi-compare-grid">
                <div
                  className="vi-summary-wide"
                  data-highlight={!comparison.sameId ? 'mismatch' : undefined}
                >
                  <dt>
                    Effective event ID{' '}
                    {!comparison.sameId && (
                      <span className="vi-inline-tag vi-inline-tag--bad">
                        different identity
                      </span>
                    )}
                  </dt>
                  <dd>
                    <div className="vi-compare-pair">
                      <div>
                        <span className="vi-compare-role">Current</span>
                        <span className="vi-mono">{result.previousIdentity}</span>
                      </div>
                      <div>
                        <span className="vi-compare-role">Candidate</span>
                        <span className="vi-mono">{result.candidateIdentity}</span>
                      </div>
                    </div>
                  </dd>
                </div>

                <div
                  className="vi-summary-wide"
                  data-highlight={result.publisherChanged ? 'changed' : undefined}
                >
                  <dt>
                    Publisher{' '}
                    {result.publisherChanged && (
                      <span className="vi-inline-tag">changed</span>
                    )}
                  </dt>
                  <dd>
                    <div className="vi-compare-pair">
                      <div>
                        <span className="vi-compare-role">Current</span>
                        <span>
                          {result.previousPublisherName ?? (
                            <span className="vi-muted-text">Not declared</span>
                          )}
                        </span>
                        {result.previousPublisherUrl && (() => {
                          const href = safeHttpUrl(result.previousPublisherUrl);
                          return href ? (
                            <span className="vi-summary-note">
                              <a href={href} rel="noopener noreferrer" className="vi-mono">
                                {result.previousPublisherUrl}
                              </a>
                            </span>
                          ) : (
                            <span className="vi-summary-note vi-mono">{result.previousPublisherUrl}</span>
                          );
                        })()}
                      </div>
                      <div>
                        <span className="vi-compare-role">Candidate</span>
                        <span>
                          {result.candidatePublisherName ?? (
                            <span className="vi-muted-text">Not declared</span>
                          )}
                        </span>
                        {result.candidatePublisherUrl && (() => {
                          const href = safeHttpUrl(result.candidatePublisherUrl);
                          return href ? (
                            <span className="vi-summary-note">
                              <a href={href} rel="noopener noreferrer" className="vi-mono">
                                {result.candidatePublisherUrl}
                              </a>
                            </span>
                          ) : (
                            <span className="vi-summary-note vi-mono">{result.candidatePublisherUrl}</span>
                          );
                        })()}
                      </div>
                    </div>
                  </dd>
                </div>

                <div
                  className="vi-summary-wide"
                  data-highlight={comparison.staleUpdatedAt ? 'warning' : undefined}
                >
                  <dt>
                    updated_at{' '}
                    {comparison.staleUpdatedAt && (
                      <span className="vi-inline-tag vi-inline-tag--warn">
                        did not advance
                      </span>
                    )}
                  </dt>
                  <dd>
                    <div className="vi-compare-pair">
                      <div>
                        <span className="vi-compare-role">Current</span>
                        <span className="vi-mono">{result.previousUpdatedAt}</span>
                      </div>
                      <div>
                        <span className="vi-compare-role">Candidate</span>
                        <span className="vi-mono">{result.candidateUpdatedAt}</span>
                      </div>
                    </div>
                  </dd>
                </div>

                <div>
                  <dt>Change impact</dt>
                  <dd className="vi-mono">{comparison.impact}</dd>
                </div>

                <div>
                  <dt>Changed fields</dt>
                  <dd>
                    {comparison.changedFields.length > 0 ? (
                      <ul className="vi-field-list">
                        {comparison.changedFields.map((field) => (
                          <li key={field}>
                            <code>{field}</code>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="vi-muted-text">None</span>
                    )}
                  </dd>
                </div>

                {result.registrationUrlChanged && (
                  <div className="vi-summary-wide" data-highlight="changed">
                    <dt>
                      Registration URL <span className="vi-inline-tag">changed</span>
                    </dt>
                    <dd>
                      <div className="vi-compare-pair">
                        <div>
                          <span className="vi-compare-role">Current</span>
                          {result.previousRegistrationUrl ? (() => {
                            const href = safeHttpUrl(result.previousRegistrationUrl);
                            return href ? (
                              <a href={href} rel="noopener noreferrer" className="vi-mono">
                                {result.previousRegistrationUrl}
                              </a>
                            ) : (
                              <span className="vi-mono">{result.previousRegistrationUrl}</span>
                            );
                          })() : (
                            <span className="vi-muted-text">Not declared</span>
                          )}
                        </div>
                        <div>
                          <span className="vi-compare-role">Candidate</span>
                          {result.candidateRegistrationUrl ? (() => {
                            const href = safeHttpUrl(result.candidateRegistrationUrl);
                            return href ? (
                              <a href={href} rel="noopener noreferrer" className="vi-mono">
                                {result.candidateRegistrationUrl}
                              </a>
                            ) : (
                              <span className="vi-mono">{result.candidateRegistrationUrl}</span>
                            );
                          })() : (
                            <span className="vi-muted-text">Not declared</span>
                          )}
                        </div>
                      </div>
                    </dd>
                  </div>
                )}

                {result.exportUidSplit && (
                  <div className="vi-summary-wide" data-highlight="mismatch">
                    <dt>Export identity</dt>
                    <dd>
                      Schema.org <code>@id</code>, JSCalendar <code>uid</code>, and iCalendar <code>UID</code> remain separate because the effective event IDs do not match.
                    </dd>
                  </div>
                )}
              </dl>
            )}

            {result.warnings.length > 0 && (
              <details className="vi-normalized-block">
                <summary>Candidate consumer warnings ({result.warnings.length})</summary>
                <ul className="vi-compare-diag-list">
                  {result.warnings.map((item, idx) => (
                    <li key={`cmp-warn-${item.code}-${item.path}-${idx}`}>
                      <code>{item.path || '(document)'}</code>: {item.message}{' '}
                      <span className="vi-muted-text">({item.code})</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
