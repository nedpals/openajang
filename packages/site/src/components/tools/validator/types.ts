import type { InspectionMode, InspectionResult } from '../../../lib/inspection-engine.ts';

export type InputSource = 'json' | 'url';
export type ResultTab = 'diagnostics' | 'preview' | 'conversions' | 'compare';

export interface ExampleOption {
  file: string;
  title: string;
}

export interface UrlProvenance {
  finalUrl: string;
  contentType: string | null;
  sourceMode: 'client-cors' | 'hosted-resolver';
}

export interface UrlLoadError {
  kind:
    | 'invalid-url'
    | 'cors-blocked'
    | 'timeout'
    | 'too-large'
    | 'http-error'
    | 'invalid-utf8'
    | 'empty'
    | 'unknown';
  message: string;
  status?: number;
}

export type CopyStatus = 'idle' | 'copied' | 'failed';

export function formatBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function countLines(text: string): number {
  return text ? text.split('\n').length : 0;
}

export function safeDownloadBase(result: InspectionResult): string {
  const raw = result.summary?.identity || result.summary?.title || 'event';
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'event';
}

export function modeLabel(mode: InspectionMode): string {
  return mode === 'consumer' ? 'Resilient (Consumer)' : 'Strict (Publisher)';
}

export function safeHttpUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback.
  }

  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}
