import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react';
import type { Freshness } from '@openajang/core/adapters';
import {
  ClientCorsAdapter,
  MAX_DOCUMENT_BYTES,
  type DocumentLoader,
} from '../../../lib/document-loader.ts';
import {
  computeConsumerPreview,
  inspectDocument,
  type InspectionMode,
  type InspectionResult,
  type InspectionStageState,
  type JsonLocation,
} from '../../../lib/inspection-engine.ts';
import CompareRevisionsPanel from './CompareRevisionsPanel.tsx';
import ConsumerPreviewPanel from './ConsumerPreviewPanel.tsx';
import ConversionsPanel from './ConversionsPanel.tsx';
import DiagnosticsPanel from './DiagnosticsPanel.tsx';
import {
  copyTextToClipboard,
  countLines,
  formatBytes,
  type CopyStatus,
  type ExampleOption,
  type InputSource,
  type ResultTab,
  type UrlLoadError,
  type UrlProvenance,
} from './types.ts';
import './ValidateAndInspect.css';

const BUILDER_HANDOFF_KEY = 'openajang:handoff:builder-json';
const EXAMPLE_TIMEOUT_MS = 10_000;

export interface ValidateAndInspectProps {
  examples: ExampleOption[];
  schemaId?: string;
  loader?: DocumentLoader;
}

const DEFAULT_RESULT: InspectionResult = {
  state: 'empty',
  mode: 'strict',
  message: 'No document checked yet. Add JSON, then validate.',
  stages: { parse: 'idle', document: 'idle' },
  diagnostics: [],
  totalDiagnostics: 0,
  warnings: [],
};

const RESULT_TABS: Array<{ id: ResultTab; label: string }> = [
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'preview', label: 'Consumer preview' },
  { id: 'conversions', label: 'Conversions' },
  { id: 'compare', label: 'Compare' },
];

function stageLabel(state: InspectionStageState): string {
  if (state === 'passed') return 'Passed';
  if (state === 'failed') return 'Failed';
  return 'Not checked';
}

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function ValidateAndInspect({
  examples,
  loader: injectedLoader,
}: ValidateAndInspectProps) {
  const defaultLoader = useMemo(() => new ClientCorsAdapter(), []);
  const loader = injectedLoader ?? defaultLoader;

  const [inputSource, setInputSource] = useState<InputSource>('json');
  const [rawText, setRawText] = useState('');
  const [selectedExample, setSelectedExample] = useState('');
  const [mode, setMode] = useState<InspectionMode>('strict');
  const [sourceNote, setSourceNote] = useState<string | null>(null);
  const [result, setResult] = useState<InspectionResult>(DEFAULT_RESULT);
  const [activeTab, setActiveTab] = useState<ResultTab>('diagnostics');
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');

  const [urlInput, setUrlInput] = useState('');
  const [urlProvenance, setUrlProvenance] = useState<UrlProvenance | null>(null);
  const [urlError, setUrlError] = useState<UrlLoadError | null>(null);

  const [freshness, setFreshness] = useState<Freshness>('fresh');
  const [clockMode, setClockMode] = useState<'now' | 'custom'>('now');
  const [customClock, setCustomClock] = useState('');
  const [compareResetToken, setCompareResetToken] = useState(0);

  const handleClockModeChange = (nextMode: 'now' | 'custom') => {
    setClockMode(nextMode);
    if (nextMode === 'custom' && !customClock) {
      setCustomClock(toLocalDateTimeInput(new Date()));
    }
  };

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resultSectionRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<ResultTab, HTMLButtonElement | null>>({
    diagnostics: null,
    preview: null,
    conversions: null,
    compare: null,
  });
  const sourceTabRefs = useRef<Record<InputSource, HTMLButtonElement | null>>({
    json: null,
    url: null,
  });
  const loadRevisionRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const cancelPendingLoad = () => {
    loadRevisionRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setBusy(false);
  };

  useEffect(() => {
    return () => {
      cancelPendingLoad();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const simulatedNow = useMemo(() => {
    if (clockMode === 'custom' && customClock) {
      const parsed = new Date(customClock);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return undefined;
  }, [clockMode, customClock]);

  const runInspection = (
    text: string,
    targetMode: InspectionMode,
    options: { moveFocus?: boolean; switchTabIfInvalid?: boolean } = {},
  ) => {
    const next = inspectDocument(text, {
      mode: targetMode,
      freshness,
      now: simulatedNow,
    });
    setResult(next);
    if (options.switchTabIfInvalid && next.state !== 'valid') {
      setActiveTab('diagnostics');
    }
    if (options.moveFocus && resultSectionRef.current) {
      resultSectionRef.current.focus({ preventScroll: true });
      if (typeof resultSectionRef.current.scrollIntoView === 'function') {
        resultSectionRef.current.scrollIntoView({ block: 'start' });
      }
    }
  };

  const loadExampleFile = async (file: string) => {
    cancelPendingLoad();
    setFileError(null);
    setUrlError(null);
    if (!file) {
      setSelectedExample('');
      setResult({
        ...DEFAULT_RESULT,
        mode,
        message: 'Choose an example, or validate the document in the editor.',
      });
      return;
    }

    setSelectedExample(file);
    const revision = loadRevisionRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), EXAMPLE_TIMEOUT_MS);
    setBusy(true);
    setResult({
      ...DEFAULT_RESULT,
      mode,
      message: 'Loading the example...',
    });

    try {
      const response = await fetch(`/examples/${encodeURIComponent(file)}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (revision !== loadRevisionRef.current) return;
      setRawText(text);
      setUrlProvenance(null);
      setSourceNote(
        `Illustrative example: ${file}. Event details were not rechecked and may be outdated.`,
      );
      runInspection(text, mode, { switchTabIfInvalid: true });
    } catch (error) {
      if (revision !== loadRevisionRef.current) return;
      setSelectedExample('');
      setResult({
        ...DEFAULT_RESULT,
        state: 'error',
        mode,
        message:
          error instanceof Error && error.name === 'AbortError'
            ? 'Loading the example timed out. Try again, or paste JSON. Your editor text has been kept.'
            : 'Could not load the example. Try again, open a file, or paste JSON. Your editor text has been kept.',
      });
    } finally {
      window.clearTimeout(timer);
      if (revision === loadRevisionRef.current) {
        setBusy(false);
        abortControllerRef.current = null;
      }
    }
  };

  const loadRemoteUrl = async (targetUrl: string) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setUrlError({
        kind: 'invalid-url',
        message: 'Enter a public HTTP or HTTPS URL.',
      });
      return;
    }

    cancelPendingLoad();
    setFileError(null);
    setUrlError(null);
    setSelectedExample('');
    const revision = loadRevisionRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setBusy(true);
    setResult({
      ...DEFAULT_RESULT,
      mode,
      message: 'Fetching the document...',
    });

    try {
      const loaded = await loader.loadUrl(trimmed, { signal: controller.signal });
      if (revision !== loadRevisionRef.current) return;
      if (!loaded.ok) {
        setUrlProvenance(null);
        setUrlError({
          kind: loaded.kind,
          message: loaded.message,
          ...(loaded.status !== undefined ? { status: loaded.status } : {}),
        });
        setResult({
          ...DEFAULT_RESULT,
          state: 'error',
          mode,
          message: loaded.message,
        });
        return;
      }

      setUrlProvenance({
        finalUrl: loaded.finalUrl,
        contentType: loaded.contentType,
        sourceMode: loaded.sourceMode,
      });
      setRawText(loaded.text);
      setSourceNote(`Loaded from ${loaded.finalUrl}.`);
      runInspection(loaded.text, mode, { switchTabIfInvalid: true });
    } catch {
      if (revision !== loadRevisionRef.current) return;
      setUrlProvenance(null);
      setUrlError({
        kind: 'unknown',
        message: 'Could not fetch this URL. Check the address and try again.',
      });
      setResult({
        ...DEFAULT_RESULT,
        state: 'error',
        mode,
        message: 'Could not fetch this URL. Your editor text has been kept.',
      });
    } finally {
      if (revision === loadRevisionRef.current) {
        setBusy(false);
        abortControllerRef.current = null;
      }
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const exampleParam = params.get('example');
    const urlParam = params.get('url');

    if (urlParam && urlParam.trim()) {
      setInputSource('url');
      setUrlInput(urlParam.trim());
      void loadRemoteUrl(urlParam.trim());
      return;
    }

    if (exampleParam && exampleParam.trim()) {
      const trimmed = exampleParam.trim();
      const matched = examples.find((item) => item.file === trimmed);
      const target = matched ? matched.file : trimmed;
      if (/^[a-z0-9._-]+\.json$/i.test(target)) {
        setInputSource('json');
        void loadExampleFile(target);
      }
    }
  }, []);

  const liveConsumerPreview = useMemo(() => {
    if (result.state !== 'valid' || !result.event) return null;
    return computeConsumerPreview(result.event, {
      freshness,
      now: simulatedNow,
    });
  }, [result.state, result.event, freshness, simulatedNow]);

  const lines = useMemo(() => countLines(rawText), [rawText]);
  const bytes = useMemo(() => formatBytes(rawText), [rawText]);
  const isValid = result.state === 'valid' && Boolean(result.event);

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    cancelPendingLoad();
    setFileError(null);
    if (!rawText.trim()) {
      runInspection('', mode);
      textareaRef.current?.focus();
      return;
    }
    runInspection(rawText, mode, { moveFocus: true, switchTabIfInvalid: true });
  };

  const handleUrlSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void loadRemoteUrl(urlInput);
  };

  const handleEditorChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    cancelPendingLoad();
    setFileError(null);
    const nextText = event.target.value;
    setRawText(nextText);
    setSelectedExample('');
    setUrlProvenance(null);
    setSourceNote('Edited document. Validation applies only to the text checked.');
    setActiveTab('diagnostics');
    setResult({
      ...DEFAULT_RESULT,
      mode,
      message: 'Document changed. Validate again to check the current text.',
    });
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      cancelPendingLoad();
      runInspection(rawText, mode, { switchTabIfInvalid: true });
    }
  };

  const handleModeChange = (nextMode: InspectionMode) => {
    setMode(nextMode);
    if (rawText.trim()) {
      runInspection(rawText, nextMode, { switchTabIfInvalid: true });
    } else {
      setResult((prev) => ({ ...prev, mode: nextMode }));
    }
  };

  const handleFormat = () => {
    cancelPendingLoad();
    setFileError(null);
    const inspected = inspectDocument(rawText, { mode, freshness, now: simulatedNow });
    if (inspected.state === 'empty' || inspected.stages.parse !== 'passed') {
      setResult(inspected);
      setActiveTab('diagnostics');
      return;
    }
    try {
      const formatted = JSON.stringify(JSON.parse(rawText), null, 2);
      setRawText(formatted);
      runInspection(formatted, mode, { switchTabIfInvalid: true });
    } catch {
      setResult(inspected);
      setActiveTab('diagnostics');
    }
  };

  const handleCopyJson = async () => {
    if (!rawText) return;
    const ok = await copyTextToClipboard(rawText);
    setCopyStatus(ok ? 'copied' : 'failed');
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopyStatus('idle'), 1800);
  };

  const handleOpenInBuilder = () => {
    if (!isValid || !rawText.trim()) return;
    try {
      sessionStorage.setItem(BUILDER_HANDOFF_KEY, rawText);
      window.location.assign('/builder/');
    } catch {
      setFileError('Could not save handoff data to session storage. Download or copy the JSON instead.');
    }
  };

  const handleClear = () => {
    cancelPendingLoad();
    setFileError(null);
    setUrlError(null);
    setUrlProvenance(null);
    setSelectedExample('');
    setRawText('');
    setSourceNote(null);
    setActiveTab('diagnostics');
    setCompareResetToken((n) => n + 1);
    setResult({
      ...DEFAULT_RESULT,
      mode,
      message: 'No document checked yet. Add JSON, then validate.',
    });
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    cancelPendingLoad();
    setFileError(null);
    setUrlError(null);
    setSelectedExample('');

    if (file.size > MAX_DOCUMENT_BYTES) {
      const message =
        'File not opened: this browser tool has a 1 MiB limit. Your current editor text has been kept.';
      setFileError(message);
      setResult({ ...DEFAULT_RESULT, state: 'error', mode, message });
      return;
    }

    const revision = loadRevisionRef.current;
    setBusy(true);
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (revision !== loadRevisionRef.current) return;
      setInputSource('json');
      setRawText(text);
      setUrlProvenance(null);
      setSourceNote(`Local file: ${file.name}. Nothing was uploaded.`);
      runInspection(text, mode, { switchTabIfInvalid: true });
    } catch {
      if (revision !== loadRevisionRef.current) return;
      const message =
        'Could not open this file as UTF-8 JSON. Your current editor text has been kept.';
      setFileError(message);
      setResult({ ...DEFAULT_RESULT, state: 'error', mode, message });
    } finally {
      if (revision === loadRevisionRef.current) {
        setBusy(false);
      }
    }
  };

  const handleLocate = (location: JsonLocation) => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(location.startOffset, location.endOffset);
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  };

  const handleSourceTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const order: InputSource[] = ['json', 'url'];
    const currentIndex = order.indexOf(inputSource);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % order.length;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + order.length) % order.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = order.length - 1;
    const nextSource = order[nextIndex];
    setInputSource(nextSource);
    sourceTabRefs.current[nextSource]?.focus();
  };

  const handleResultTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    event.preventDefault();
    const enabledTabs = RESULT_TABS.filter((tab) => tab.id === 'diagnostics' || isValid);
    const activeIndex = enabledTabs.findIndex((tab) => tab.id === RESULT_TABS[currentIndex].id);
    let nextIndex = activeIndex;
    if (event.key === 'ArrowRight') nextIndex = (activeIndex + 1) % enabledTabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (activeIndex - 1 + enabledTabs.length) % enabledTabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = enabledTabs.length - 1;
    const nextTab = enabledTabs[nextIndex];
    if (!nextTab) return;
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <div className="vi-workbench">
      <div className="vi-pane vi-input-pane">
        <div className="vi-source-bar">
          <div className="vi-segmented" role="tablist" aria-label="Input source">
            <button
              ref={(el) => {
                sourceTabRefs.current.json = el;
              }}
              type="button"
              role="tab"
              id="vi-source-tab-json"
              aria-selected={inputSource === 'json'}
              aria-controls="vi-source-panel-json"
              tabIndex={inputSource === 'json' ? 0 : -1}
              className={inputSource === 'json' ? 'is-active' : undefined}
              onClick={() => setInputSource('json')}
              onKeyDown={handleSourceTabKeyDown}
            >
              JSON
            </button>
            <button
              ref={(el) => {
                sourceTabRefs.current.url = el;
              }}
              type="button"
              role="tab"
              id="vi-source-tab-url"
              aria-selected={inputSource === 'url'}
              aria-controls="vi-source-panel-url"
              tabIndex={inputSource === 'url' ? 0 : -1}
              className={inputSource === 'url' ? 'is-active' : undefined}
              onClick={() => setInputSource('url')}
              onKeyDown={handleSourceTabKeyDown}
            >
              Load from URL
            </button>
          </div>

          <fieldset className="vi-mode-fieldset">
            <legend className="vi-sr-only">Validation mode</legend>
            <div className="vi-segmented" role="radiogroup" aria-label="Validation mode">
              <label className={mode === 'strict' ? 'is-active' : undefined}>
                <input
                  type="radio"
                  name="vi-mode"
                  value="strict"
                  checked={mode === 'strict'}
                  onChange={() => handleModeChange('strict')}
                />
                <span>Strict (Publisher)</span>
              </label>
              <label className={mode === 'consumer' ? 'is-active' : undefined}>
                <input
                  type="radio"
                  name="vi-mode"
                  value="consumer"
                  checked={mode === 'consumer'}
                  onChange={() => handleModeChange('consumer')}
                />
                <span>Resilient (Consumer)</span>
              </label>
            </div>
          </fieldset>
        </div>

        <div
          id="vi-source-panel-json"
          role="tabpanel"
          aria-labelledby="vi-source-tab-json"
          hidden={inputSource !== 'json'}
          className="vi-source-panel"
        >
          <div className="vi-toolbar">
            <div className="vi-example-picker">
              <label htmlFor="validator-sample">Load an example</label>
              <select
                id="validator-sample"
                value={selectedExample}
                onChange={(e) => void loadExampleFile(e.target.value)}
                disabled={busy}
              >
                <option value="">Choose an event...</option>
                {examples.map((example) => (
                  <option key={example.file} value={example.file}>
                    {example.title}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="secondary vi-open-file"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
            >
              Open JSON file
            </button>
            <input
              ref={fileInputRef}
              id="validator-file-input"
              type="file"
              accept=".json,application/json,application/vnd.openajang+json"
              onChange={(e) => void handleFileChange(e)}
              hidden
            />
          </div>
        </div>

        <div
          id="vi-source-panel-url"
          role="tabpanel"
          aria-labelledby="vi-source-tab-url"
          hidden={inputSource !== 'url'}
          className="vi-source-panel"
        >
          <form className="vi-url-form" onSubmit={handleUrlSubmit}>
            <label htmlFor="validator-url">Public JSON URL</label>
            <div className="vi-url-row">
              <input
                id="validator-url"
                type="url"
                placeholder="https://example.org/events/meetup.openajang.json"
                value={urlInput}
                aria-invalid={urlError ? 'true' : undefined}
                aria-describedby={urlError ? 'validator-url-hint validator-url-error' : 'validator-url-hint'}
                onChange={(e) => setUrlInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" disabled={busy}>
                {busy ? 'Loading...' : 'Load URL'}
              </button>
            </div>
            <p id="validator-url-hint" className="vi-hint">
              Fetches the URL directly from your browser with no credentials.
            </p>
          </form>

          {urlProvenance && (
            <dl className="vi-provenance">
              <div>
                <dt>Final URL</dt>
                <dd className="vi-mono">{urlProvenance.finalUrl}</dd>
              </div>
              <div>
                <dt>Content-Type</dt>
                <dd className="vi-mono">{urlProvenance.contentType ?? '(not sent)'}</dd>
              </div>
            </dl>
          )}

          {urlError && (
            <div id="validator-url-error" className="vi-url-error" role="alert">
              <p><strong>{urlError.message}</strong></p>
              {urlError.kind === 'cors-blocked' && (
                <p className="vi-hint">
                  Browsers block cross-origin responses that omit <code>Access-Control-Allow-Origin</code>. Download the file locally and open it under the JSON tab, or fetch it with the CLI or <code>@openajang/resolver</code>.
                </p>
              )}
            </div>
          )}
        </div>

        <form className="vi-editor-form" onSubmit={handleSubmit} aria-busy={busy}>
          <div className="vi-input-heading">
            <label htmlFor="validator-input">Event JSON</label>
            <span className="vi-input-meta">
              {lines} {lines === 1 ? 'line' : 'lines'} · {bytes.toLocaleString('en-US')} bytes
            </span>
          </div>
          <textarea
            ref={textareaRef}
            id="validator-input"
            rows={16}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            aria-describedby="validator-input-help validator-source-note"
            placeholder="Paste one OpenAjang event object here."
            value={rawText}
            onChange={handleEditorChange}
            onKeyDown={handleEditorKeyDown}
          />
          {fileError && (
            <p className="vi-inline-error" role="alert">
              {fileError}
            </p>
          )}
          <p id="validator-input-help" className="vi-hint">
            UTF-8 JSON, up to 1 MiB. Press Ctrl+Enter (Cmd+Enter on Mac) to validate.
          </p>
          <p id="validator-source-note" className="vi-hint">
            {sourceNote ?? (
              <>
                Examples are illustrative fixtures; see{' '}
                <a href="/docs/reference/#example-provenance">example provenance</a>.
              </>
            )}
          </p>
          <div className="vi-actions">
            <button type="submit" disabled={busy}>
              Validate
            </button>
            <button
              type="button"
              className="secondary"
              onClick={handleFormat}
              disabled={busy}
            >
              Format JSON
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => void handleCopyJson()}
              disabled={!rawText}
            >
              {copyStatus === 'copied'
                ? 'Copied'
                : copyStatus === 'failed'
                  ? 'Copy failed'
                  : 'Copy JSON'}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={handleOpenInBuilder}
              disabled={!isValid}
            >
              Open in Builder
            </button>
            <button type="button" className="secondary" onClick={handleClear}>
              Clear
            </button>
          </div>
        </form>
      </div>

      <section
        ref={resultSectionRef}
        className="vi-pane vi-results-pane"
        aria-labelledby="vi-results-heading"
        tabIndex={-1}
        data-state={result.state}
      >
        <div className="vi-results-header">
          <h2 id="vi-results-heading">Inspection results</h2>
          <p
            className="vi-status-banner"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-state={result.state}
          >
            {result.message}
          </p>
          <dl className="vi-stages" aria-label="Validation stages">
            <div>
              <dt>Strict JSON parsing</dt>
              <dd data-state={result.stages.parse}>{stageLabel(result.stages.parse)}</dd>
            </div>
            <div>
              <dt>Schema and document rules</dt>
              <dd data-state={result.stages.document}>{stageLabel(result.stages.document)}</dd>
            </div>
          </dl>
        </div>

        <div className="vi-result-tabs" role="tablist" aria-label="Inspection views">
          {RESULT_TABS.map((tab, index) => {
            const disabled = tab.id !== 'diagnostics' && !isValid;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`vi-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`vi-panel-${tab.id}`}
                disabled={disabled}
                tabIndex={selected ? 0 : -1}
                className={`vi-tab ${selected ? 'is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleResultTabKeyDown(e, index)}
              >
                {tab.label}
                {tab.id === 'diagnostics' && result.totalDiagnostics > 0 && (
                  <span className="vi-tab-count vi-tab-count--bad">
                    {result.totalDiagnostics}
                  </span>
                )}
                {tab.id === 'diagnostics' &&
                  result.totalDiagnostics === 0 &&
                  result.warnings.length > 0 && (
                    <span className="vi-tab-count vi-tab-count--warn">
                      {result.warnings.length}
                    </span>
                  )}
              </button>
            );
          })}
        </div>

        <div
          id="vi-panel-diagnostics"
          role="tabpanel"
          aria-labelledby="vi-tab-diagnostics"
          hidden={activeTab !== 'diagnostics'}
          className="vi-tabpanel"
        >
          <DiagnosticsPanel result={result} onLocate={handleLocate} />
        </div>

        <div
          id="vi-panel-preview"
          role="tabpanel"
          aria-labelledby="vi-tab-preview"
          hidden={activeTab !== 'preview'}
          className="vi-tabpanel"
        >
          <ConsumerPreviewPanel
            event={result.event}
            preview={liveConsumerPreview}
            freshness={freshness}
            clockMode={clockMode}
            customClock={customClock}
            onFreshnessChange={setFreshness}
            onClockModeChange={handleClockModeChange}
            onCustomClockChange={setCustomClock}
          />
        </div>

        <div
          id="vi-panel-conversions"
          role="tabpanel"
          aria-labelledby="vi-tab-conversions"
          hidden={activeTab !== 'conversions'}
          className="vi-tabpanel"
        >
          <ConversionsPanel result={result} />
        </div>

        <div
          id="vi-panel-compare"
          role="tabpanel"
          aria-labelledby="vi-tab-compare"
          hidden={activeTab !== 'compare'}
          className="vi-tabpanel"
        >
          <CompareRevisionsPanel
            event={result.event}
            mode={mode}
            resetToken={compareResetToken}
          />
        </div>
      </section>
    </div>
  );
}
