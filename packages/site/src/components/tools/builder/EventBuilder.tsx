import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addCoOrganizer,
  addHistory,
  addTicket,
  clearLocationDetails,
  commitCustomFilename,
  createInitialState,
  deriveBuilderView,
  exportJson,
  exportZip,
  importJsonText,
  loadAutosave,
  removeCoOrganizer,
  removeHistory,
  removeTicket,
  resolvePendingFilename,
  restoreStateSnapshot,
  saveAutosave,
  serializeDraft,
  setCustomFilename,
  setIncludeSchema,
  setPublisherBase,
  setPublishingMode,
  updateCoOrganizer,
  updateDate,
  updateField,
  updateHistory,
  updateTicket,
  useSuggestedPublisherUrl,
  type BuilderState,
  type DatePrefix,
  type LocationKind,
  type PublishingMode,
} from '../../../lib/builder-session';
import { LocalStorageDraftStore } from '../../../lib/draft-store';
import { BuilderForm } from './BuilderForm';
import './EventBuilder.css';
import {
  HANDOFF_STORAGE_KEY,
  triggerBlobDownload,
  type BuilderExample,
  type ConfirmKind,
  type UndoAction,
} from './field-utils';
import { FileIcon, SaveIcon, UndoIcon } from './icons';
import { OutputPane, type PreviewTab } from './OutputPane';

export interface EventBuilderProps {
  examples?: BuilderExample[];
}

function detectBrowserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

const SSR_PLACEHOLDER_ID = 'urn:uuid:00000000-0000-0000-0000-000000000000';
const SSR_PLACEHOLDER_NOW = '1970-01-01T00:00:00.000Z';

export function EventBuilder({ examples = [] }: EventBuilderProps) {
  const draftStore = useMemo(() => new LocalStorageDraftStore(), []);
  const [detectedZone, setDetectedZone] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autosaveReadyRef = useRef(false);
  const hasUserChangeRef = useRef(false);
  const pendingSaveRef = useRef<BuilderState | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const importRevisionRef = useRef(0);
  const importAbortRef = useRef<AbortController | null>(null);

  const [state, setState] = useState<BuilderState>(() =>
    createInitialState({
      id: SSR_PLACEHOLDER_ID,
      now: SSR_PLACEHOLDER_NOW,
      detectedZone: '',
    }),
  );
  const latestStateRef = useRef<BuilderState>(state);
  latestStateRef.current = state;
  const [selectedExample, setSelectedExample] = useState('');
  const [activeTab, setActiveTab] = useState<PreviewTab>('preview');
  const [hasInteracted, setHasInteracted] = useState(false);
  const [exportAttempted, setExportAttempted] = useState(false);
  const [touchedFields, setTouchedFields] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'good' | 'warn'>('info');
  const [exportNotice, setExportNotice] = useState('');
  const [exportError, setExportError] = useState(false);
  const [hasExported, setHasExported] = useState(false);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const [undoAction, setUndoAction] = useState<UndoAction | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmKind | null>(null);

  const view = useMemo(() => deriveBuilderView(state), [state]);

  const showStatus = (message: string, tone: 'info' | 'good' | 'warn' = 'info') => {
    setNotice(message);
    setNoticeTone(tone);
  };

  const applyMutation = (
    updater: (prev: BuilderState) => BuilderState,
    options: { markInteracted?: boolean; clearUndo?: boolean } = {},
  ) => {
    hasUserChangeRef.current = true;
    if (options.markInteracted !== false) {
      setHasInteracted(true);
    }
    if (options.clearUndo) {
      setUndoAction(null);
    }
    setExportNotice('');
    setExportError(false);
    setState((prev) => updater(prev));
  };

  const cancelPendingImport = () => {
    importRevisionRef.current += 1;
    importAbortRef.current?.abort();
    importAbortRef.current = null;
  };

  const resetToFresh = (message = 'Started a new event.') => {
    cancelPendingImport();
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = null;
    draftStore.clear();
    hasUserChangeRef.current = false;
    const params = new URLSearchParams(window.location.search);
    const next = createInitialState({
      site: params.get('site') ?? undefined,
      organizer: params.get('organizer') ?? undefined,
      detectedZone: detectedZone || detectBrowserZone(),
    });
    setState(next);
    setSelectedExample('');
    setHasInteracted(false);
    setExportAttempted(false);
    setTouchedFields(new Set());
    setRestoredDraft(false);
    setUndoAction(null);
    setConfirmAction(null);
    setExportNotice('');
    setExportError(false);
    showStatus(message, 'info');
  };

  const applyImport = (text: string, fileName: string, sourceLabel?: string) => {
    const result = importJsonText(text, fileName, latestStateRef.current);
    if (!result.ok) {
      showStatus(result.error, 'warn');
      return;
    }
    hasUserChangeRef.current = true;
    setState(result.state);
    setHasInteracted(false);
    setExportAttempted(false);
    setTouchedFields(new Set());
    setRestoredDraft(false);
    setUndoAction(null);
    setConfirmAction(null);
    setExportNotice('');
    setExportError(false);
    showStatus(sourceLabel ?? result.notice, 'good');
  };

  // Mount hydration in strict priority order:
  // 1. sessionStorage handoff from Validator ("Open in Builder")
  // 2. ?example=<file> query parameter
  // 3. Saved autosave in LocalStorageDraftStore
  // 4. Fresh state with ?site=, ?organizer=, and detectedZone
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const browserZone = detectBrowserZone();
    setDetectedZone(browserZone);

    const hydrate = async () => {
      // 1. Validator handoff
      let handoff: string | null = null;
      try {
        handoff = window.sessionStorage.getItem(HANDOFF_STORAGE_KEY);
        if (handoff !== null) {
          window.sessionStorage.removeItem(HANDOFF_STORAGE_KEY);
        }
      } catch {
        handoff = null;
      }

      if (handoff !== null) {
        const result = importJsonText(handoff, 'validator-handoff.openajang.json');
        if (!cancelled) {
          if (result.ok) {
            setState(result.state);
            hasUserChangeRef.current = true;
            showStatus('Loaded event from the validator. Review and edit it below.', 'good');
          } else {
            showStatus(`Could not load handed-off event: ${result.error}`, 'warn');
          }
          autosaveReadyRef.current = true;
        }
        return;
      }

      // 2. ?example=<file>
      const exampleParam = params.get('example')?.trim();
      if (exampleParam && /^[a-z0-9._-]+\.json$/i.test(exampleParam)) {
        const controller = new AbortController();
        importAbortRef.current = controller;
        const revision = ++importRevisionRef.current;
        try {
          const response = await fetch(`/examples/${encodeURIComponent(exampleParam)}`, {
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          const text = await response.text();
          if (cancelled || revision !== importRevisionRef.current) return;
          const result = importJsonText(text, exampleParam);
          if (result.ok) {
            setState(result.state);
            setSelectedExample(exampleParam);
            showStatus(`Loaded example ${exampleParam}.`, 'good');
          } else {
            showStatus(result.error, 'warn');
          }
        } catch (error) {
          if (
            !cancelled &&
            revision === importRevisionRef.current &&
            !(error instanceof Error && error.name === 'AbortError')
          ) {
            showStatus(`Could not load example "${exampleParam}".`, 'warn');
          }
        } finally {
          if (revision === importRevisionRef.current) {
            importAbortRef.current = null;
          }
        }
        if (!cancelled) {
          autosaveReadyRef.current = true;
        }
        return;
      }

      // 3. Autosave recovery
      const saved = loadAutosave(draftStore);
      if (saved) {
        if (!cancelled) {
          setState(saved);
          setRestoredDraft(true);
          autosaveReadyRef.current = true;
        }
        return;
      }

      // 4. Fresh state with URL params
      const site = params.get('site') ?? undefined;
      const organizer = params.get('organizer') ?? undefined;
      if (!cancelled) {
        setState(createInitialState({ site, organizer, detectedZone: browserZone }));
        autosaveReadyRef.current = true;
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [draftStore]);

  // Debounced autosave to LocalStorageDraftStore, flushed on unmount
  useEffect(() => {
    if (!autosaveReadyRef.current || !hasUserChangeRef.current) return;
    pendingSaveRef.current = state;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      if (pendingSaveRef.current) {
        saveAutosave(draftStore, pendingSaveRef.current);
        pendingSaveRef.current = null;
      }
      saveTimerRef.current = null;
    }, 150);
  }, [state, draftStore]);

  useEffect(() => {
    const flushAutosave = () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingSaveRef.current) {
        saveAutosave(draftStore, pendingSaveRef.current);
        pendingSaveRef.current = null;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushAutosave();
    };
    window.addEventListener('pagehide', flushAutosave);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushAutosave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      cancelPendingImport();
      flushAutosave();
    };
  }, [draftStore]);

  const handleSaveDraftFile = () => {
    try {
      const text = serializeDraft(state);
      triggerBlobDownload(
        new Blob([text], { type: 'application/json' }),
        'event.openajang-draft.json',
      );
      showStatus('Saved draft file event.openajang-draft.json.', 'good');
    } catch (error) {
      showStatus(
        `Could not save draft: ${error instanceof Error ? error.message : 'invalid draft'}`,
        'warn',
      );
    }
  };

  const fetchExampleAndImport = async (file: string, title: string) => {
    cancelPendingImport();
    const controller = new AbortController();
    importAbortRef.current = controller;
    const revision = importRevisionRef.current;
    try {
      const response = await fetch(`/examples/${encodeURIComponent(file)}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (revision !== importRevisionRef.current) return;
      applyImport(text, file, `Loaded example ${title}.`);
    } catch (error) {
      if (
        revision === importRevisionRef.current &&
        !(error instanceof Error && error.name === 'AbortError')
      ) {
        showStatus(`Could not load example "${file}".`, 'warn');
      }
    } finally {
      if (revision === importRevisionRef.current) {
        importAbortRef.current = null;
      }
    }
  };

  const handleExampleSelect = async (file: string) => {
    setSelectedExample(file);
    if (!file) return;
    const match = examples.find((entry) => entry.file === file);
    if (view.isDirty) {
      setConfirmAction({
        type: 'load-example',
        file,
        title: match?.title ?? file,
      });
      return;
    }
    await fetchExampleAndImport(file, match?.title ?? file);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    cancelPendingImport();
    try {
      const buffer = await file.arrayBuffer();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      if (view.isDirty) {
        setConfirmAction({ type: 'import-file', fileName: file.name, text });
        return;
      }
      applyImport(text, file.name);
    } catch (error) {
      showStatus(
        `Could not read file: ${error instanceof Error ? error.message : 'invalid UTF-8 JSON'}`,
        'warn',
      );
    }
  };

  const handleConfirm = async () => {
    const action = confirmAction;
    if (!action) return;
    setConfirmAction(null);
    if (action.type === 'start-fresh' || action.type === 'new-event') {
      resetToFresh(
        action.type === 'start-fresh'
          ? 'Cleared saved draft and started a new event.'
          : 'Started a new event.',
      );
      return;
    }
    if (action.type === 'import-file') {
      cancelPendingImport();
      applyImport(action.text, action.fileName);
      return;
    }
    if (action.type === 'load-example') {
      await fetchExampleAndImport(action.file, action.title);
    }
  };

  const handleNewEventClick = () => {
    if (view.isDirty) {
      setConfirmAction({ type: 'new-event' });
      return;
    }
    resetToFresh('Started a new event.');
  };

  const handleClearLocation = (kind: LocationKind) => {
    const label = kind === 'physical' ? 'venue' : 'online';
    const snapshot = state;
    applyMutation((prev) => clearLocationDetails(prev, kind));
    setUndoAction({ label: `Removed ${label} details.`, snapshot });
  };

  const handleRemoveCoOrganizer = (index: number) => {
    const name = String(state.coOrganizers[index]?.name ?? '').trim();
    const snapshot = state;
    applyMutation((prev) => removeCoOrganizer(prev, index));
    setUndoAction({
      label: name ? `Removed co-organizer "${name}".` : `Removed co-organizer ${index + 1}.`,
      snapshot,
    });
  };

  const handleRemoveTicket = (index: number) => {
    const name = String(state.tickets[index]?.name ?? '').trim();
    const snapshot = state;
    applyMutation((prev) => removeTicket(prev, index));
    setUndoAction({
      label: name ? `Removed ticket "${name}".` : `Removed ticket ${index + 1}.`,
      snapshot,
    });
  };

  const handleRemoveHistory = (index: number) => {
    const snapshot = state;
    applyMutation((prev) => removeHistory(prev, index));
    setUndoAction({ label: `Removed earlier start ${index + 1}.`, snapshot });
  };

  const handleUndo = () => {
    if (!undoAction) return;
    const { snapshot } = undoAction;
    hasUserChangeRef.current = true;
    setState((prev) => restoreStateSnapshot(prev, snapshot));
    setUndoAction(null);
    showStatus('Undid the last removal.', 'info');
  };

  const handleDownloadJson = () => {
    setExportAttempted(true);
    const result = exportJson(state);
    if (!result.ok) {
      setExportNotice(result.error);
      setExportError(true);
      return;
    }
    triggerBlobDownload(
      new Blob([result.json], { type: 'application/vnd.openajang+json' }),
      result.filename,
    );
    hasUserChangeRef.current = true;
    setState(result.nextState);
    setHasExported(true);
    setExportNotice(`JSON download started (${result.filename}).`);
    setExportError(false);
  };

  const handleDownloadZip = () => {
    setExportAttempted(true);
    const result = exportZip(state);
    if (!result.ok) {
      setExportNotice(result.error);
      setExportError(true);
      return;
    }
    triggerBlobDownload(
      new Blob([result.zipBytes as BlobPart], { type: 'application/zip' }),
      result.zipFilename,
    );
    hasUserChangeRef.current = true;
    setState(result.nextState);
    setHasExported(true);
    setExportNotice(`ZIP download started (${result.zipFilename}).`);
    setExportError(false);
  };

  const handleBlurField = (key: string) => {
    setTouchedFields((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const showValidationErrors = hasInteracted || exportAttempted;
  const mobileStatusText = view.validation.valid
    ? '(ready)'
    : !showValidationErrors && view.validation.missingRequired.length > 0
      ? `(${view.validation.missingRequired.length} required)`
      : `(${view.validation.errors.length} to fix)`;

  const confirmMessage =
    confirmAction?.type === 'start-fresh'
      ? 'Discard this restored draft and start fresh?'
      : confirmAction?.type === 'new-event'
        ? 'Discard your changes and start a new event?'
        : confirmAction?.type === 'load-example'
          ? `Discard your changes and load "${confirmAction.title}"?`
          : confirmAction?.type === 'import-file'
            ? `Discard your changes and open "${confirmAction.fileName}"?`
            : '';

  return (
    <div className="eb-root">
      {/* Top toolbar */}
      <div className="eb-toolbar" role="region" aria-label="Event file actions">
        {examples.length > 0 ? (
          <div className="eb-example-picker">
            <label htmlFor="eb-example-select">Load an example</label>
            <select
              id="eb-example-select"
              value={selectedExample}
              onChange={(e) => void handleExampleSelect(e.target.value)}
            >
              <option value="">Choose an event…</option>
              {examples.map((example) => (
                <option key={example.file} value={example.file}>
                  {example.title}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="eb-toolbar-actions">
          <button
            type="button"
            className="eb-btn eb-btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            <FileIcon size={16} />
            Open JSON file
          </button>
          <input
            ref={fileInputRef}
            id="eb-import-input"
            type="file"
            accept=".json,application/json,application/vnd.openajang+json"
            aria-label="Open event or draft JSON file"
            hidden
            onChange={(e) => void handleFileChange(e)}
          />
          <button
            type="button"
            className="eb-btn eb-btn-secondary"
            onClick={handleSaveDraftFile}
          >
            <SaveIcon size={16} />
            Save draft file
          </button>
          <button
            type="button"
            className="eb-btn eb-btn-secondary"
            onClick={handleNewEventClick}
          >
            New event
          </button>
        </div>
      </div>

      {/* Inline two-step confirmation banner (non-recovery actions) */}
      {confirmAction && confirmAction.type !== 'start-fresh' ? (
        <div
          className="eb-banner eb-banner-warn"
          role="alertdialog"
          aria-label="Confirm discarding changes"
        >
          <p className="eb-inline-confirm-text">{confirmMessage}</p>
          <div className="eb-banner-actions">
            <button
              type="button"
              className="eb-btn eb-btn-danger eb-btn-sm"
              onClick={() => void handleConfirm()}
            >
              Confirm
            </button>
            <button
              type="button"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={() => setConfirmAction(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {/* Draft recovery banner */}
      {restoredDraft ? (
        <div className="eb-banner eb-banner-info" role="status">
          <p>Restored your unsaved draft from this browser.</p>
          <div className="eb-banner-actions">
            <button
              type="button"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={() => setConfirmAction({ type: 'start-fresh' })}
            >
              Start fresh
            </button>
          </div>
          {confirmAction?.type === 'start-fresh' ? (
            <div className="eb-inline-confirm" role="alertdialog" aria-label="Confirm starting fresh">
              <span className="eb-inline-confirm-text">{confirmMessage}</span>
              <button
                type="button"
                className="eb-btn eb-btn-danger eb-btn-sm"
                onClick={() => void handleConfirm()}
              >
                Confirm
              </button>
              <button
                type="button"
                className="eb-btn eb-btn-secondary eb-btn-sm"
                onClick={() => setConfirmAction(null)}
              >
                Cancel
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Undo banner */}
      {undoAction ? (
        <div className="eb-banner eb-banner-info" role="status">
          <p>{undoAction.label}</p>
          <div className="eb-banner-actions">
            <button
              type="button"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={handleUndo}
            >
              <UndoIcon size={14} />
              Undo
            </button>
            <button
              type="button"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={() => setUndoAction(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {/* General status notice */}
      {notice ? (
        <div className={`eb-banner eb-banner-${noticeTone}`} role="status">
          <p>{notice}</p>
          <div className="eb-banner-actions">
            <button
              type="button"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={() => setNotice('')}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <p className="eb-mobile-jump">
        <a href="#preview-panel">Preview &amp; export {mobileStatusText}</a>
      </p>

      {/* Main 2-column workbench */}
      <div className="eb-layout">
        <BuilderForm
          state={state}
          view={view}
          detectedZone={detectedZone}
          touchedFields={touchedFields}
          showAllErrors={showValidationErrors}
          onFieldChange={(name, value) => applyMutation((prev) => updateField(prev, name, value))}
          onDateChange={(prefix: DatePrefix, patch) =>
            applyMutation((prev) => updateDate(prev, prefix, patch))
          }
          onPublishingModeChange={(mode: PublishingMode) =>
            applyMutation((prev) => setPublishingMode(prev, mode), { markInteracted: false })
          }
          onPublisherBaseChange={(base) =>
            applyMutation((prev) => setPublisherBase(prev, base), { markInteracted: false })
          }
          onUseSuggestedUrl={() =>
            applyMutation((prev) => useSuggestedPublisherUrl(prev))
          }
          onCustomFilenameChange={(value) =>
            applyMutation((prev) => setCustomFilename(prev, value))
          }
          onCustomFilenameBlur={() =>
            applyMutation((prev) => commitCustomFilename(prev), { markInteracted: false })
          }
          onResolvePendingFilename={(choice) =>
            applyMutation((prev) => resolvePendingFilename(prev, choice), {
              markInteracted: false,
            })
          }
          onIncludeSchemaChange={(include) =>
            applyMutation((prev) => setIncludeSchema(prev, include), { markInteracted: false })
          }
          onClearLocation={handleClearLocation}
          onAddCoOrganizer={() => applyMutation((prev) => addCoOrganizer(prev))}
          onUpdateCoOrganizer={(index, path, value) =>
            applyMutation((prev) => updateCoOrganizer(prev, index, path, value))
          }
          onRemoveCoOrganizer={handleRemoveCoOrganizer}
          onAddTicket={() => applyMutation((prev) => addTicket(prev))}
          onUpdateTicket={(index, path, value) =>
            applyMutation((prev) => updateTicket(prev, index, path, value))
          }
          onRemoveTicket={handleRemoveTicket}
          onAddHistory={(initialValue) =>
            applyMutation((prev) => addHistory(prev, initialValue))
          }
          onUpdateHistory={(index, patch) =>
            applyMutation((prev) => updateHistory(prev, index, patch))
          }
          onRemoveHistory={handleRemoveHistory}
          onBlurField={handleBlurField}
        />

        <OutputPane
          view={view}
          publishingMode={state.publishingMode}
          activeTab={activeTab}
          showValidationErrors={showValidationErrors}
          exportNotice={exportNotice}
          exportError={exportError}
          hasExported={hasExported}
          onTabChange={setActiveTab}
          onDownloadJson={handleDownloadJson}
          onDownloadZip={handleDownloadZip}
        />
      </div>
    </div>
  );
}
