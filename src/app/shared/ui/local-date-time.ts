/** The browser-local minute contract inherited from datetime-local. Never parse date-only strings as UTC. */
export function parseLocalDateTime(value: string): Date | null {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})$/.exec(value);
  if (!match) return null;
  const [, y, m, d, h, min] = match.map(Number);
  const result = new Date(0);
  result.setFullYear(y, m - 1, d);
  result.setHours(h, min, 0, 0);
  return y > 0 && result.getFullYear() === y && result.getMonth() === m - 1 && result.getDate() === d &&
    result.getHours() === h && result.getMinutes() === min ? result : null;
}

const pad = (value: number, digits = 2) => String(value).padStart(digits, '0');
export function localDatePart(date: Date): string {
  return pad(date.getFullYear(), 4) + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}
export function localTimePart(date: Date): string {
  return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

/** Existing query helpers accept explicit UTC/offset timestamps as well as browser-local minute strings. */
export function boundaryTime(value: string): number {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
    ? parseLocalDateTime(value)?.getTime() ?? NaN : Date.parse(value);
}
