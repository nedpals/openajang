import type { OpenAjangEvent } from '@openajang/core';
import type { Freshness } from '@openajang/core/adapters';
import type { ConsumerPreview } from '../../../lib/inspection-engine.ts';
import { demoteEventHeadings } from '../../../scripts/event-html.ts';

function safeHttpUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

interface ConsumerPreviewPanelProps {
  event: OpenAjangEvent | undefined;
  preview: ConsumerPreview | null;
  freshness: Freshness;
  clockMode: 'now' | 'custom';
  customClock: string;
  onFreshnessChange: (freshness: Freshness) => void;
  onClockModeChange: (mode: 'now' | 'custom') => void;
  onCustomClockChange: (value: string) => void;
}

const FRESHNESS_OPTIONS: Array<{ value: Freshness; label: string }> = [
  { value: 'fresh', label: 'Fresh' },
  { value: 'stale', label: 'Stale' },
  { value: 'unknown', label: 'Unknown' },
];

const PRICING_LABELS: Record<ConsumerPreview['pricing'], string> = {
  free: 'free',
  paid: 'paid',
  mixed: 'mixed',
  unpublished: 'unpublished',
};

function suppressedReason(
  event: OpenAjangEvent,
  preview: ConsumerPreview,
  freshness: Freshness,
): string {
  const { policy } = preview;
  if (event.status === 'cancelled' || event.status === 'postponed' || event.status === 'completed') {
    return `Event status is ${event.status}.`;
  }
  if (policy.timing === 'ended' || policy.timing === 'started') {
    return `Event timing is ${policy.timing} at the simulated clock.`;
  }
  if (policy.timing === 'unknown') {
    return 'Event start/end timing could not be determined.';
  }
  if (policy.displayState === 'none') {
    return 'Document has no registration object.';
  }
  if (policy.displayState === 'closed') {
    return 'Published registration status is closed.';
  }
  if (policy.displayState === 'not_yet_open') {
    return 'Published registration status is not_yet_open and opening time has not passed.';
  }
  if (freshness !== 'fresh') {
    return `Data freshness is ${freshness}; active prompts are downgraded.`;
  }
  if (policy.cautious) {
    return 'Published registration status conflicts with opening or closing deadlines.';
  }
  if (!event.registration?.url) {
    return 'No registration URL is published.';
  }
  return 'Suppressed by consumer display policy.';
}

export default function ConsumerPreviewPanel({
  event,
  preview,
  freshness,
  clockMode,
  customClock,
  onFreshnessChange,
  onClockModeChange,
  onCustomClockChange,
}: ConsumerPreviewPanelProps) {
  if (!event || !preview) {
    return (
      <div className="vi-unavailable">
        <p>Consumer preview is available after the document passes validation.</p>
        <p className="vi-hint">
          Fix any errors in Diagnostics, or switch to Resilient (Consumer) mode to check whether optional-field normalization lets the event pass.
        </p>
      </div>
    );
  }

  const { policy, pricing } = preview;
  const reason = suppressedReason(event, preview, freshness);

  return (
    <div className="vi-preview-panel">
      <div className="vi-sim-controls" aria-label="Consumer simulation controls">
        <fieldset className="vi-sim-group">
          <legend>Data freshness</legend>
          <div className="vi-segmented" role="radiogroup" aria-label="Data freshness">
            {FRESHNESS_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={freshness === option.value ? 'is-active' : undefined}
              >
                <input
                  type="radio"
                  name="vi-freshness"
                  value={option.value}
                  checked={freshness === option.value}
                  onChange={() => onFreshnessChange(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="vi-sim-group">
          <legend>Simulated clock</legend>
          <div className="vi-clock-row">
            <div className="vi-segmented" role="radiogroup" aria-label="Simulated clock mode">
              <label className={clockMode === 'now' ? 'is-active' : undefined}>
                <input
                  type="radio"
                  name="vi-clock-mode"
                  value="now"
                  checked={clockMode === 'now'}
                  onChange={() => onClockModeChange('now')}
                />
                <span>Now</span>
              </label>
              <label className={clockMode === 'custom' ? 'is-active' : undefined}>
                <input
                  type="radio"
                  name="vi-clock-mode"
                  value="custom"
                  checked={clockMode === 'custom'}
                  onChange={() => onClockModeChange('custom')}
                />
                <span>Custom</span>
              </label>
            </div>
            {clockMode === 'custom' && (
              <label className="vi-clock-input-wrap">
                <span className="vi-sr-only">Custom date and time</span>
                <input
                  type="datetime-local"
                  value={customClock}
                  onChange={(e) => onCustomClockChange(e.target.value)}
                />
              </label>
            )}
          </div>
        </fieldset>
      </div>

      <section className="vi-block" aria-labelledby="vi-policy-heading">
        <h3 id="vi-policy-heading" className="vi-subheading">
          Display policy readout
        </h3>
        <dl className="vi-policy-grid">
          <div>
            <dt>displayState</dt>
            <dd className="vi-mono">{policy.displayState}</dd>
          </div>
          <div>
            <dt>allowActivePrompts</dt>
            <dd className="vi-mono">{String(policy.allowActivePrompts)}</dd>
          </div>
          <div>
            <dt>cautious</dt>
            <dd className="vi-mono">{String(policy.cautious)}</dd>
          </div>
          <div>
            <dt>timing</dt>
            <dd className="vi-mono">{policy.timing}</dd>
          </div>
          <div>
            <dt>pricing</dt>
            <dd className="vi-mono">{PRICING_LABELS[pricing]}</dd>
          </div>
          <div>
            <dt>action</dt>
            <dd>
              {policy.action ? (() => {
                const actionHref = safeHttpUrl(policy.action.url);
                return (
                  <span className="vi-action-value">
                    <strong>{policy.action.label}</strong>{' '}
                    {actionHref ? (
                      <a href={actionHref} rel="noopener noreferrer">
                        {policy.action.url}
                      </a>
                    ) : (
                      <span className="vi-mono">{policy.action.url}</span>
                    )}
                  </span>
                );
              })() : (
                <span className="vi-muted-text">Suppressed: {reason}</span>
              )}
              {policy.action && policy.cautious && (
                <small className="vi-action-note">{reason}</small>
              )}
            </dd>
          </div>
        </dl>
      </section>

      <section className="vi-block" aria-labelledby="vi-rendered-heading">
        <h3 id="vi-rendered-heading" className="vi-subheading">
          Rendered event preview
        </h3>
        <article
          className="vi-event-card"
          dangerouslySetInnerHTML={{ __html: demoteEventHeadings(preview.html) }}
        />
      </section>
    </div>
  );
}
