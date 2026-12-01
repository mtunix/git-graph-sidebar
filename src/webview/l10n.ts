import { WEBVIEW_STRING_KEYS, type WebviewStrings } from '../protocol';
import { relativeTime } from './format';

/** VS Code's display language, which the host sets as the page's `lang`; undefined falls back to the runtime's. */
function displayLocale(): string | undefined {
  try {
    return Intl.getCanonicalLocales(document.documentElement.lang)[0];
  } catch (error) {
    // No or a malformed language tag.
    if (error instanceof RangeError) {
      return undefined;
    }
    throw error;
  }
}

function isWebviewStrings(value: unknown): value is WebviewStrings {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entries = new Map<string, unknown>(Object.entries(value));
  return WEBVIEW_STRING_KEYS.every((key) => typeof entries.get(key) === 'string');
}

function readStrings(): WebviewStrings {
  const value: unknown = JSON.parse(document.getElementById('strings')?.textContent ?? 'null');
  if (!isWebviewStrings(value)) {
    throw new Error('The webview HTML carries no complete #strings data block.');
  }
  return value;
}

/** Localised by the host; see `webviewStrings` in the glue. */
export const strings: WebviewStrings = readStrings();

const locale = displayLocale();
const relativeFormat = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
// The built-in graph's hover format.
const dateFormat = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: 'numeric' });
const numberFormat = new Intl.NumberFormat(locale);

/** E.g. "3 days ago", for an epoch-ms date. */
export function formatRelativeDate(date: number): string {
  const { value, unit } = relativeTime(date, Date.now());
  return relativeFormat.format(value, unit);
}

export function formatDate(date: number): string {
  return dateFormat.format(date);
}

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}
