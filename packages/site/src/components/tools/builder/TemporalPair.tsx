import type { TemporalFieldState } from '../../../lib/builder-session';
import type { TemporalControl } from '../../../scripts/temporal';

interface TemporalPairProps {
  idPrefix: string;
  hiddenName?: string;
  hiddenValue?: string;
  dateLabel: string;
  timeLabel: string;
  requiredDate?: boolean;
  requiredTime?: boolean;
  value: TemporalFieldState;
  helpText?: string;
  error?: { message: string; control: TemporalControl };
  showError: boolean;
  offsetChoices: { value: string; offset: string }[];
  onChange: (patch: Partial<{ date: string; time: string; offset: string }>) => void;
  onBlur: (controlId: string) => void;
}

export function TemporalPair({
  idPrefix,
  hiddenName,
  hiddenValue,
  dateLabel,
  timeLabel,
  requiredDate = false,
  requiredTime = false,
  value,
  helpText,
  error,
  showError,
  offsetChoices,
  onChange,
  onBlur,
}: TemporalPairProps) {
  const dateId = `${idPrefix}-date`;
  const timeId = `${idPrefix}-time`;
  const offsetId = `${idPrefix}-offset`;
  const helpId = `${idPrefix}-help`;
  const errorId = `${idPrefix}-error`;

  const dateInvalid = showError && error?.control === 'date';
  const timeInvalid = showError && error?.control === 'time';
  const offsetInvalid = showError && error?.control === 'offset';

  const describedBy = (isInvalid: boolean) =>
    [helpText ? helpId : '', isInvalid ? errorId : ''].filter(Boolean).join(' ') || undefined;

  return (
    <div className="eb-temporal-group">
      {hiddenName ? <input type="hidden" name={hiddenName} value={hiddenValue ?? ''} /> : null}
      <div className="eb-row">
        <div className="eb-field">
          <label className="eb-label" htmlFor={dateId}>
            {dateLabel}
            {requiredDate ? <span className="eb-req"> (required)</span> : null}
          </label>
          <input
            id={dateId}
            className="eb-input"
            type="date"
            required={requiredDate}
            value={value.date}
            aria-invalid={dateInvalid ? 'true' : undefined}
            aria-describedby={describedBy(dateInvalid)}
            onChange={(e) => onChange({ date: e.target.value })}
            onBlur={() => onBlur(dateId)}
          />
        </div>
        <div className="eb-field">
          <label className="eb-label" htmlFor={timeId}>
            {timeLabel}
            {requiredTime ? <span className="eb-req"> (required)</span> : <span className="eb-req"> (optional)</span>}
          </label>
          <input
            id={timeId}
            className="eb-input"
            type="time"
            required={requiredTime}
            value={value.time}
            aria-invalid={timeInvalid ? 'true' : undefined}
            aria-describedby={describedBy(timeInvalid)}
            onChange={(e) => onChange({ time: e.target.value })}
            onBlur={() => onBlur(timeId)}
          />
        </div>
      </div>
      {offsetChoices.length >= 2 ? (
        <div className="eb-field eb-temporal-offset">
          <label className="eb-label" htmlFor={offsetId}>
            Choose time offset (clock change)
          </label>
          <select
            id={offsetId}
            className="eb-select"
            value={value.offset}
            aria-invalid={offsetInvalid ? 'true' : undefined}
            aria-describedby={describedBy(offsetInvalid)}
            onChange={(e) => onChange({ offset: e.target.value })}
            onBlur={() => onBlur(offsetId)}
          >
            <option value="">Choose an offset…</option>
            {offsetChoices.map((choice) => (
              <option key={choice.offset} value={choice.offset}>
                UTC{choice.offset}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {showError && error ? (
        <span id={errorId} className="eb-field-error">
          {error.message}
        </span>
      ) : helpText ? (
        <p id={helpId} className="eb-hint">
          {helpText}
        </p>
      ) : null}
    </div>
  );
}
