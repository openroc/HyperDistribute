// desktop/src/renderer/lib/i18n.ts
//
// The language of the user interface.
//
// A small own implementation instead of a i18n library: the app has a few
// hundred texts, they all live in two flat dictionaries, and a library would
// only add a dependency and a build risk for no gain.
//
// How it works:
//   - the dictionaries are plain objects: key -> text
//   - `t(key, params?)` returns the text of the current language and replaces
//     the placeholders {name} with the given values
//   - a key that is missing in the current language falls back to English and
//     then to the key itself, so a missing text is visible but never breaks
//     the page
//   - `t()` reads the reactive `locale`, so a template that calls it is
//     re-rendered when the language changes
//
// The chosen language is kept in the local storage of the renderer. The
// first start follows the language of the system.

import { ref } from 'vue';
import { en } from '../locales/en';
import { zhCN } from '../locales/zh-CN';

// The languages the user can choose.
export type LocaleKey = 'en' | 'zh-CN';

// The values that are put into the placeholders of a text.
export type MessageParams = Record<string, string | number>;

// The key of the language in the local storage.
const STORAGE_KEY = 'hyperdistribute.locale';

// The language that is used when nothing else fits.
export const DEFAULT_LOCALE: LocaleKey = 'en';

// The languages of the settings page. The label is written in the language
// itself - a user who does not speak the current language still recognizes
// their own.
export const availableLocales: { value: LocaleKey; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'zh-CN', label: '简体中文' },
];

const messages: Record<LocaleKey, Record<string, string>> = {
  en,
  'zh-CN': zhCN,
};

// The language of the system - used when the user did not choose one yet.
function detectSystemLocale(): LocaleKey {
  try {
    const lang = String(navigator?.language || '').toLowerCase();
    if (lang.startsWith('zh')) return 'zh-CN';
  } catch {
    // A browser without navigator is not expected here, but the app must not
    // break because of it.
  }
  return DEFAULT_LOCALE;
}

// The language the user chose on an earlier run.
function readStoredLocale(): LocaleKey | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && Object.prototype.hasOwnProperty.call(messages, raw)) {
      return raw as LocaleKey;
    }
  } catch {
    // The local storage can be blocked - the app still works with the
    // language of the system.
  }
  return null;
}

// The language of the interface right now. It is exported as well, so a
// caller outside of a component (a test, a script) can read it.
export const locale = ref<LocaleKey>(readStoredLocale() ?? detectSystemLocale());

// Writes the language of the document - it is used by the browser for the
// text selection and by the accessibility tools.
function applyDocumentLanguage(value: LocaleKey): void {
  try {
    document?.documentElement?.setAttribute('lang', value);
  } catch {
    // No document (a test run) - the language is still set for the app.
  }
}

applyDocumentLanguage(locale.value);

// Switches the language of the interface and remembers it for the next start.
export function setLocale(next: LocaleKey): void {
  if (!Object.prototype.hasOwnProperty.call(messages, next)) return;
  locale.value = next;
  applyDocumentLanguage(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The language is not remembered, but it is applied.
  }
}

// The text of a key in the current language.
//
// The parameters are put into the placeholders {name}. A placeholder without
// a value stays as it is - that makes a mistake in the caller visible.
export function t(key: string, params?: MessageParams): string {
  // The reactive read: a template that calls t() is re-rendered when the
  // language changes.
  const current = locale.value;
  const dictionary = messages[current] || messages[DEFAULT_LOCALE];
  let text = dictionary[key];
  if (text === undefined) text = messages[DEFAULT_LOCALE][key];
  if (text === undefined) return key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

// Joins the sentences of a longer text.
//
// The languages do not use the same separator between two sentences: Chinese
// writes them one after the other, English puts a space in front of the second
// one. A part that does not end with a Chinese full stop keeps a space even
// in Chinese - that happens when it ends with a message of the backend, which
// is written in English.
//
// The helper keeps that difference out of the callers.
export function joinSentences(parts: string[]): string {
  const list = parts.map((part) => part.trim()).filter((part) => part.length > 0);
  if (list.length < 2) return list.join('');
  const chinese = locale.value === 'zh-CN';
  let out = list[0];
  for (let i = 1; i < list.length; i += 1) {
    const previous = out.slice(-1);
    const separator = chinese && /[。！？，、；：]/.test(previous) ? '' : ' ';
    out += separator + list[i];
  }
  return out;
}

// The texts of the interface for a component.
export function useI18n() {
  return { t, locale, setLocale, availableLocales };
}
