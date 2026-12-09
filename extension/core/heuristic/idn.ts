/*
 * Internationalised-domain analysis for Tier-1 lookalike detection.
 *
 * Punycode (`xn--`) is ordinary for legitimate non-English sites, so it is NOT suspicious by itself.
 * A label is suspicious only when it
 *   (a) mixes scripts (e.g. Latin + Cyrillic), or
 *   (b) cannot be decoded as valid punycode, or
 *   (c) reduces, after confusable/diacritic folding, to a well-known brand label that it does not literally equal.
 * Pure functions; the punycode decoder implements RFC 3492 so no dependency is required.
 */

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;

function adapt(delta: number, numPoints: number, first: boolean): number {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / numPoints);
  let k = 0;
  while (d > ((BASE - T_MIN) * T_MAX) >> 1) {
    d = Math.floor(d / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * d) / (d + SKEW));
}

/** Decodes the part of a label after `xn--`. Returns null for malformed input. */
export function punycodeDecode(input: string): string | null {
  if (input.length === 0 || input.length > 59) return null;
  const basicEnd = Math.max(input.lastIndexOf('-'), 0);
  const output: number[] = [];
  for (let j = 0; j < basicEnd; j++) {
    const c = input.charCodeAt(j);
    if (c >= 128) return null;
    output.push(c);
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  let idx = basicEnd > 0 ? basicEnd + 1 : 0;
  while (idx < input.length) {
    const oldi = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (idx >= input.length) return null;
      const cp = input.charCodeAt(idx++);
      const digit = cp - 48 < 10 ? cp - 22 : cp - 65 < 26 ? cp - 65 : cp - 97 < 26 ? cp - 97 : BASE;
      if (digit >= BASE) return null;
      i += digit * w;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      w *= BASE - t;
    }
    const len = output.length + 1;
    bias = adapt(i - oldi, len, oldi === 0);
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff) return null;
    output.splice(i++, 0, n);
  }
  try {
    return String.fromCodePoint(...output);
  } catch {
    return null;
  }
}

const SCRIPT_TESTS: Array<[string, RegExp]> = [
  ['Latin', /\p{Script=Latin}/u],
  ['Cyrillic', /\p{Script=Cyrillic}/u],
  ['Greek', /\p{Script=Greek}/u],
  ['Armenian', /\p{Script=Armenian}/u],
  ['Hebrew', /\p{Script=Hebrew}/u],
  ['Arabic', /\p{Script=Arabic}/u],
  ['Han', /\p{Script=Han}/u],
  ['Hiragana', /\p{Script=Hiragana}/u],
  ['Katakana', /\p{Script=Katakana}/u],
  ['Hangul', /\p{Script=Hangul}/u],
  ['Thai', /\p{Script=Thai}/u],
  ['Devanagari', /\p{Script=Devanagari}/u]
];

/** Scripts present in the letters of a label, with legitimate CJK combinations merged. */
export function scriptsOf(text: string): Set<string> {
  const found = new Set<string>();
  for (const ch of text) {
    if (!/\p{L}/u.test(ch)) continue;
    let matched = 'Other';
    for (const [name, re] of SCRIPT_TESTS) {
      if (re.test(ch)) {
        matched = name;
        break;
      }
    }
    found.add(matched);
  }
  if (found.has('Han') || found.has('Hiragana') || found.has('Katakana')) {
    const hasJapaneseKana = found.has('Hiragana') || found.has('Katakana');
    for (const s of ['Han', 'Hiragana', 'Katakana']) found.delete(s);
    found.add(hasJapaneseKana ? 'Japanese' : 'Han');
  }
  if (found.has('Hangul') && found.has('Han')) found.delete('Han');
  return found;
}

const CONFUSABLES: Record<string, string> = {
  '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0445': 'x', '\u0443': 'y', '\u0456': 'i',
  '\u0458': 'j', '\u0455': 's', '\u0501': 'd', '\u04bb': 'h', '\u051b': 'q', '\u051d': 'w', '\u04cf': 'l', '\u0475': 'v',
  '\u03bf': 'o', '\u03b1': 'a', '\u03c1': 'p', '\u03bd': 'v', '\u03b9': 'i', '\u03b5': 'e', '\u03ba': 'k', '\u03c5': 'u', '\u03c7': 'x',
  '\u0131': 'i', '\u0251': 'a', '\u0269': 'l', '\u01c0': 'l', '\u0261': 'g'
};

/** Folds confusable letters and diacritics to ASCII so a spoof can be compared with the brand it imitates. */
export function confusableSkeleton(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFD')) {
    if (/\p{M}/u.test(ch)) continue;
    out += CONFUSABLES[ch] ?? ch;
  }
  return out.normalize('NFKC').toLowerCase();
}

/** Digit-for-letter substitutions used in leet-style typosquats (paypa1, g00gle). */
export function leetFold(text: string): string {
  return text.replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's');
}

export interface IdnLabelAnalysis {
  decoded: string | null;
  isIdn: boolean;
  malformed: boolean;
  mixedScript: boolean;
  scripts: string[];
  skeleton: string;
}

export function analyzeLabel(label: string): IdnLabelAnalysis {
  const isPuny = label.startsWith('xn--');
  const decoded = isPuny ? punycodeDecode(label.slice(4)) : label;
  if (decoded === null) return { decoded: null, isIdn: true, malformed: true, mixedScript: false, scripts: [], skeleton: label };
  const scripts = scriptsOf(decoded);
  return {
    decoded,
    isIdn: isPuny || /[^\x00-\x7f]/.test(label),
    malformed: false,
    mixedScript: scripts.size > 1,
    scripts: [...scripts],
    skeleton: confusableSkeleton(decoded)
  };
}

/**
 * Evaluates whether a single hostname label exhibits homoglyph or brand-confusable spoofing.
 * Plain non-English IDNs (e.g. Japanese, Arabic, accented German/French, native Cyrillic words)
 * return false unless they mix scripts, cannot decode, fold whole-script Cyrillic/Greek into
 * pure ASCII, or imitate a protected brand skeleton without matching it literally.
 */
export function isHomoglyphLabel(label: string, protectedBrandSkeletons?: ReadonlySet<string>): boolean {
  const a = analyzeLabel(label);
  if (a.malformed || a.mixedScript) return true;
  if (!a.isIdn || a.decoded === null) return false;

  const hasConfusableScript = a.scripts.includes('Cyrillic') || a.scripts.includes('Greek');
  if (hasConfusableScript && /^[a-z0-9-]+$/.test(a.skeleton) && a.skeleton.length >= 4) {
    return true;
  }
  if (protectedBrandSkeletons && a.skeleton.length >= 4 && protectedBrandSkeletons.has(a.skeleton) && a.skeleton !== a.decoded.toLowerCase()) {
    return true;
  }
  return false;
}
