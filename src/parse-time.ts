/** Seconds from `95`, `95.5`, `1:35` or `1:35.5` (a comma works too), or null when the text is not a time. */
export function parseTime(text: string): number | null {
  const m = /^(?:(\d+):(?=[0-5]\d(?!\d)))?(\d+(?:[.,]\d+)?)$/.exec(text.trim());
  return m && Number(m[1] ?? 0) * 60 + Number(m[2].replace(',', '.'));
}

/** `95.5` as `1:35.5`. Rounds down, so a shown time never lies past the end it stands for. */
export function showTime(seconds: number): string {
  const hundredths = Math.floor(seconds * 100 + 1e-6);
  const rest = String((hundredths % 6000) / 100);
  return `${Math.floor(hundredths / 6000)}:${/^\d(\.|$)/.test(rest) ? '0' : ''}${rest}`;
}

export type StartError = 'format' | 'range';

/** The start time someone typed, or what is wrong with it. `last` is the latest start that still fits in the song. */
export function readStart(text: string, last: number): number | StartError {
  const start = parseTime(text);
  if (start === null) return 'format';
  return start <= last ? start : 'range';
}
