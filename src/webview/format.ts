const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `then` relative to `now` (epoch ms) in the largest whole unit, rounded towards zero; negative is past. */
export function relativeTime(then: number, now: number): { readonly value: number; readonly unit: Intl.RelativeTimeFormatUnit } {
  const seconds = Math.abs(then - now) / 1000;
  const days = seconds / DAY;
  const [amount, unit]: [number, Intl.RelativeTimeFormatUnit] =
    seconds < MINUTE
      ? [seconds, 'second']
      : seconds < HOUR
        ? [seconds / MINUTE, 'minute']
        : seconds < DAY
          ? [seconds / HOUR, 'hour']
          : days < 7
            ? [days, 'day']
            : days < 30
              ? [days / 7, 'week']
              : days < 365
                ? [Math.min(days / 30, 11), 'month']
                : [days / 365, 'year'];
  const value = Math.floor(amount);
  return { value: then < now ? -value : value, unit };
}

/** Fills `{0}`, `{1}`… like `vscode.l10n.t`; a placeholder without an argument stays. */
export function fillPlaceholders(template: string, args: readonly (string | number)[]): string {
  return template.replace(/\{(\d+)\}/g, (placeholder, index: string) => {
    const arg = args[Number(index)];
    return arg === undefined ? placeholder : String(arg);
  });
}
