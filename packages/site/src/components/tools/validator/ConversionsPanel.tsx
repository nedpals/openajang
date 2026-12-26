import { useEffect, useRef, useState } from 'react';
import type { InspectionResult } from '../../../lib/inspection-engine.ts';
import {
  copyTextToClipboard,
  safeDownloadBase,
  triggerDownload,
  type CopyStatus,
} from './types.ts';

interface ConversionsPanelProps {
  result: InspectionResult;
}

interface ConversionCardProps {
  id: string;
  title: string;
  output: string | null;
  diagnostics: string[];
  filename: string;
  mimeType: string;
}

function ConversionCard({
  id,
  title,
  output,
  diagnostics,
  filename,
  mimeType,
}: ConversionCardProps) {
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (output === null) return;
    const ok = await copyTextToClipboard(output);
    setCopyStatus(ok ? 'copied' : 'failed');
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopyStatus('idle'), 1800);
  };

  const handleDownload = () => {
    if (output === null) return;
    triggerDownload(filename, output, mimeType);
  };

  const isDeclined = output === null;

  return (
    <section
      className={`vi-conv-card ${isDeclined ? 'is-declined' : ''}`}
      aria-labelledby={`${id}-heading`}
    >
      <div className="vi-conv-header">
        <div className="vi-conv-title-wrap">
          <h3 id={`${id}-heading`} className="vi-subheading">
            {title}
          </h3>
          <span
            className={`vi-badge ${isDeclined ? 'vi-badge--bad' : 'vi-badge--good'}`}
          >
            {isDeclined ? 'Declined' : 'Available'}
          </span>
        </div>
        {!isDeclined && (
          <div className="vi-conv-actions">
            <button type="button" className="vi-btn-flat" onClick={handleCopy}>
              {copyStatus === 'copied'
                ? 'Copied'
                : copyStatus === 'failed'
                  ? 'Copy failed'
                  : 'Copy'}
            </button>
            <button type="button" className="vi-btn-flat" onClick={handleDownload}>
              Download
            </button>
          </div>
        )}
      </div>

      {isDeclined ? (
        <div className="vi-conv-declined">
          <p className="vi-declined-lead">
            Conversion declined for this event.
          </p>
          {diagnostics.length > 0 && (
            <ul className="vi-conv-notes">
              {diagnostics.map((note, idx) => (
                <li key={`${id}-diag-${idx}`}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          {diagnostics.length > 0 && (
            <ul className="vi-conv-notes">
              {diagnostics.map((note, idx) => (
                <li key={`${id}-note-${idx}`}>{note}</li>
              ))}
            </ul>
          )}
          <pre className="vi-code-block">
            <code>{output}</code>
          </pre>
        </>
      )}
    </section>
  );
}

export default function ConversionsPanel({ result }: ConversionsPanelProps) {
  const conversions = result.conversions;
  if (result.state !== 'valid' || !conversions) {
    return (
      <div className="vi-unavailable">
        <p>Format conversions are available after the document passes validation.</p>
        <p className="vi-hint">
          Fix any errors in Diagnostics, or test whether Resilient (Consumer) mode accepts the document.
        </p>
      </div>
    );
  }

  const base = safeDownloadBase(result);

  return (
    <div className="vi-conversions-panel">
      <ConversionCard
        id="vi-conv-schemaorg"
        title="Schema.org JSON-LD"
        output={JSON.stringify(conversions.schemaOrg.result, null, 2)}
        diagnostics={conversions.schemaOrg.diagnostics}
        filename={`${base}.schemaorg.json`}
        mimeType="application/ld+json;charset=utf-8"
      />
      <ConversionCard
        id="vi-conv-jscalendar"
        title="JSCalendar"
        output={
          conversions.jsCalendar.result === null
            ? null
            : JSON.stringify(conversions.jsCalendar.result, null, 2)
        }
        diagnostics={conversions.jsCalendar.diagnostics}
        filename={`${base}.jscalendar.json`}
        mimeType="application/jscalendar+json;charset=utf-8"
      />
      <ConversionCard
        id="vi-conv-icalendar"
        title="iCalendar (.ics)"
        output={conversions.iCalendar.result}
        diagnostics={conversions.iCalendar.diagnostics}
        filename={`${base}.ics`}
        mimeType="text/calendar;charset=utf-8"
      />
    </div>
  );
}
