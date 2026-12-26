import React, { useEffect, useRef, useState } from 'react';
import type { BuilderView, PublishingMode } from '../../../lib/builder-session';
import { demoteEventHeadings } from '../../../scripts/event-html.ts';
import {
  focusTargetElement,
  formatByteSize,
  resolveErrorTarget,
  resolveMissingTargetId,
} from './field-utils';
import { CheckIcon, CopyIcon, DownloadIcon } from './icons';

export type PreviewTab = 'preview' | 'json';

interface OutputPaneProps {
  view: BuilderView;
  publishingMode: PublishingMode;
  activeTab: PreviewTab;
  showValidationErrors: boolean;
  exportNotice: string;
  exportError: boolean;
  hasExported: boolean;
  onTabChange: (tab: PreviewTab) => void;
  onDownloadJson: () => void;
  onDownloadZip: () => void;
}

export function OutputPane({
  view,
  publishingMode,
  activeTab,
  showValidationErrors,
  exportNotice,
  exportError,
  hasExported,
  onTabChange,
  onDownloadJson,
  onDownloadZip,
}: OutputPaneProps) {
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [nextStepsOpen, setNextStepsOpen] = useState(false);
  const jsonCopyTimerRef = useRef<number | null>(null);
  const snippetCopyTimerRef = useRef<number | null>(null);
  const tabRefs = useRef<Record<PreviewTab, HTMLButtonElement | null>>({
    preview: null,
    json: null,
  });

  useEffect(() => {
    return () => {
      if (jsonCopyTimerRef.current !== null) window.clearTimeout(jsonCopyTimerRef.current);
      if (snippetCopyTimerRef.current !== null) window.clearTimeout(snippetCopyTimerRef.current);
    };
  }, []);

  const missing = view.validation.missingRequired;
  const errors = view.validation.errors;
  const pendingFilename = view.pendingFilenameProposal;

  const isCalmChecklist =
    !view.validation.valid &&
    !pendingFilename &&
    !showValidationErrors &&
    missing.length > 0;

  const copyText = async (
    text: string,
    onDone: (ok: boolean) => void,
    timerRef: React.RefObject<number | null>,
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        onDone(false);
      }, 1800);
    } catch {
      onDone(false);
    }
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const order: PreviewTab[] = ['preview', 'json'];
    const currentIndex = order.indexOf(activeTab);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % order.length;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + order.length) % order.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = order.length - 1;
    const nextTab = order[nextIndex];
    onTabChange(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const handleJump = (e: React.MouseEvent<HTMLAnchorElement>, targetId: string) => {
    e.preventDefault();
    focusTargetElement(targetId);
  };

  const isZipPrimary = publishingMode === 'zip-kit';
  const showNextStepsOpen = nextStepsOpen || hasExported;

  return (
    <aside className="eb-side" id="preview-panel" aria-label="Output and export">
      <p className="eb-mobile-jump">
        <a href="#builder-form">Back to event details</a>
      </p>
      <h2 className="eb-side-heading">Preview &amp; export</h2>

      {/* Validation status box */}
      <div
        className="eb-status-box"
        data-state={
          pendingFilename
            ? 'checklist'
            : view.validation.valid
              ? 'valid'
              : isCalmChecklist
                ? 'checklist'
                : 'invalid'
        }
        role="status"
        aria-live="polite"
      >
        {pendingFilename ? (
          <>
            <p className="eb-status-title">Choose a file name before downloading.</p>
            <p className="eb-hint">
              <a
                href="#advanced-publishing-options"
                onClick={(e) => handleJump(e, 'eb-filename')}
              >
                Review file name choice
              </a>
            </p>
          </>
        ) : view.validation.valid ? (
          <p className="eb-status-title">
            <CheckIcon size={16} />
            Ready to download.
          </p>
        ) : isCalmChecklist ? (
          <>
            <p className="eb-status-title">
              Fill in {missing.length} required {missing.length === 1 ? 'detail' : 'details'} to
              download:
            </p>
            <ul className="eb-checklist-links">
              {missing.map((item) => {
                const targetId = resolveMissingTargetId(item.path);
                return (
                  <li key={item.path}>
                    <a href={`#${targetId}`} onClick={(e) => handleJump(e, targetId)}>
                      {item.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            <p className="eb-status-title">
              {errors.length} {errors.length === 1 ? 'issue' : 'issues'} to fix before downloading:
            </p>
            <ul className="eb-status-list">
              {errors.map((err, index) => {
                const target = resolveErrorTarget(
                  err.path,
                  err.code,
                  err.message,
                  view.validation.dateErrors,
                );
                return (
                  <li key={`${err.path}-${err.code ?? index}-${index}`}>
                    <a
                      href={`#${target.targetId}`}
                      onClick={(e) => handleJump(e, target.targetId)}
                    >
                      {target.label}: {err.message}
                    </a>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {/* Tabbed preview */}
      <div className="eb-tablist" role="tablist" aria-label="Output preview">
        <button
          ref={(el) => {
            tabRefs.current.preview = el;
          }}
          id="eb-tab-preview"
          type="button"
          role="tab"
          className="eb-tab"
          aria-selected={activeTab === 'preview'}
          aria-controls="eb-panel-preview"
          tabIndex={activeTab === 'preview' ? 0 : -1}
          onClick={() => onTabChange('preview')}
          onKeyDown={handleTabKeyDown}
        >
          Event preview
        </button>
        <button
          ref={(el) => {
            tabRefs.current.json = el;
          }}
          id="eb-tab-json"
          type="button"
          role="tab"
          className="eb-tab"
          aria-selected={activeTab === 'json'}
          aria-controls="eb-panel-json"
          tabIndex={activeTab === 'json' ? 0 : -1}
          onClick={() => onTabChange('json')}
          onKeyDown={handleTabKeyDown}
        >
          JSON
        </button>
      </div>

      {activeTab === 'preview' ? (
        <div
          id="eb-panel-preview"
          role="tabpanel"
          aria-labelledby="eb-tab-preview"
          className="eb-tabpanel"
        >
          <div
            className="eb-preview-card"
            dangerouslySetInnerHTML={{ __html: demoteEventHeadings(view.previewHtml) }}
          />
        </div>
      ) : (
        <div
          id="eb-panel-json"
          role="tabpanel"
          aria-labelledby="eb-tab-json"
          className="eb-tabpanel"
        >
          <div className="eb-json-bar">
            <span className="eb-json-meta">
              {view.filename} · {formatByteSize(view.json)}
            </span>
            <button
              type="button"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={() => copyText(view.json, setCopiedJson, jsonCopyTimerRef)}
            >
              {copiedJson ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
              {copiedJson ? 'Copied' : 'Copy JSON'}
            </button>
          </div>
          <label htmlFor="eb-generated-json" className="eb-sr-only">
            Generated event JSON
          </label>
          <textarea
            id="eb-generated-json"
            className="eb-json-output"
            readOnly
            spellCheck={false}
            value={view.json}
          />
          <p className="eb-hint">
            The <code>updated_at</code> timestamp updates when you download.
          </p>
        </div>
      )}

      {/* Export buttons */}
      <div className="eb-export-actions">
        {isZipPrimary ? (
          <>
            <button
              id="eb-download-zip"
              type="button"
              className="eb-btn"
              disabled={!view.canExport}
              onClick={onDownloadZip}
            >
              <DownloadIcon size={17} />
              Download website files (ZIP)
            </button>
            <button
              id="eb-download-json"
              type="button"
              className="eb-btn eb-btn-secondary"
              disabled={!view.canExport}
              onClick={onDownloadJson}
            >
              <DownloadIcon size={17} />
              Download JSON
            </button>
          </>
        ) : (
          <>
            <button
              id="eb-download-json"
              type="button"
              className="eb-btn"
              disabled={!view.canExport}
              onClick={onDownloadJson}
            >
              <DownloadIcon size={17} />
              Download JSON
            </button>
            <button
              id="eb-download-zip"
              type="button"
              className="eb-btn eb-btn-secondary"
              disabled={!view.canExport}
              onClick={onDownloadZip}
            >
              <DownloadIcon size={17} />
              Download website files (ZIP)
            </button>
          </>
        )}
      </div>

      {exportNotice ? (
        <p
          className="eb-export-notice"
          data-error={exportError ? 'true' : undefined}
          role="status"
          aria-live="polite"
        >
          {exportNotice}
        </p>
      ) : null}

      {/* Next steps to publish */}
      <details
        className="eb-next-steps"
        open={showNextStepsOpen}
        onToggle={(e) => setNextStepsOpen(e.currentTarget.open)}
      >
        <summary>Next steps to publish</summary>
        <div className="eb-next-steps-body">
          {isZipPrimary ? (
            <ol>
              <li>Unzip the downloaded archive.</li>
              <li>Upload <code>index.html</code> and <code>{view.filename}</code> together over HTTPS.</li>
              <li>When updating details later, replace the same JSON file name so links stay valid.</li>
            </ol>
          ) : (
            <ol>
              <li>Upload <code>{view.filename}</code> to the same folder as your event page over HTTPS.</li>
              <li>Add this tag inside your event page <code>&lt;head&gt;</code> so apps can find the file:</li>
            </ol>
          )}
          <div className="eb-snippet-box">
            <code>{view.discoveryLinkSnippet}</code>
            <button
              type="button"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={() => copyText(view.discoveryLinkSnippet, setCopiedSnippet, snippetCopyTimerRef)}
            >
              {copiedSnippet ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
              {copiedSnippet ? 'Copied' : 'Copy link tag'}
            </button>
          </div>
          <p className="eb-hint">
            See <a href="/docs/publish-your-first-event/">Publish your first event</a> for GitHub
            Pages and static hosting examples.
          </p>
        </div>
      </details>
    </aside>
  );
}
