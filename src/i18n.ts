import { signal } from '@preact/signals';
import { family } from './catalog';
import { amps as enAmps, text as enText, type AmpText, type Text } from './locales/en';

export type { AmpText, Text };
export type Key = keyof Text;
/** Locale code from a file name in `src/locales/`, such as `en` or `pt-BR`. */
export type Lang = string;

export interface Locale {
  name: string;
  text: Text;
  amps: AmpText;
}

type LocaleModule = { name: string; text: Text; amps: AmpText };

const modules = import.meta.glob<LocaleModule>('./locales/*.ts', { eager: true });
const localeCode = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*$/;

function codeOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1, -3);
}

/** Every language discovered from `src/locales/<code>.ts`. */
export const locales: Record<string, Locale> = {};
for (const [path, mod] of Object.entries(modules)) {
  const code = codeOf(path);
  if (!localeCode.test(code) || !mod?.name || !mod.text || !mod.amps) continue;
  locales[code] = { name: mod.name, text: mod.text, amps: mod.amps };
}

export const languages = Object.entries(locales)
  .map(([code, locale]) => ({ code, name: locale.name }))
  .sort((a, b) => (a.code === 'en' ? -1 : b.code === 'en' ? 1 : a.name.localeCompare(b.name, 'en')));

/** Map a saved value or `navigator.language` onto a registered locale, including regional tags such as `fr-CA`. */
export function matchLang(tag: string | null | undefined): Lang | undefined {
  if (!tag) return;
  const codes = Object.keys(locales);
  const lower = tag.toLowerCase();
  const exact = codes.find((code) => code.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split('-')[0];
  const baseMatch = codes.find((code) => code.toLowerCase() === base);
  if (baseMatch) return baseMatch;
  const prefixed = codes.filter((code) => code.toLowerCase().startsWith(`${base}-`));
  return prefixed.length === 1 ? prefixed[0] : undefined;
}

function initialLang(): Lang {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem('calco-lang');
  } catch {
    // Site data may be blocked. Use the browser language instead.
  }
  return matchLang(saved) ?? matchLang(navigator.language) ?? 'en';
}

export const lang = signal<Lang>(initialLang());
export function setLang(l: Lang) {
  const next = matchLang(l);
  if (!next) return;
  lang.value = next;
  document.documentElement.lang = next;
  try {
    localStorage.setItem('calco-lang', next);
  } catch {
    // The selection still applies for this visit.
  }
}
document.documentElement.lang = lang.value;

function current(): Locale {
  return locales[lang.value] ?? locales.en;
}

export function t(key: Key, ...args: (string | number)[]): string {
  const value = current().text[key] || enText[key];
  return value.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)]));
}

/** Amp family description, or the imported-amp note, falling back to English. */
export function ampBlurb(id: string): string {
  const fam = family(id);
  const locale = current();
  const amps = locale.amps as Record<string, string>;
  return amps[fam] || (enAmps as Record<string, string>)[fam] || locale.text.addedByYou || enText.addedByYou;
}

export function num(x: number, digits = 1): string {
  const r = Number(x.toFixed(digits)) || 0; // no "-0.0"
  return r.toLocaleString(lang.value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
