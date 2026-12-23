// The one check for text a person reads before copying or sending it: project briefs, the decision prompt and context packs.

// Characters that draw nothing but are in none of the refused categories: combining grapheme joiner, Hangul fillers,
// Khmer inherent vowels, Mongolian and other variation selectors (U+FE0F follows ordinary emoji), blank Braille,
// private use, noncharacters and the default-ignorable blocks. Explicit ranges, because an older engine may not know the property.
const UNSEEN = "\\u034f\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u2065\\u2800\\u3164\\ufe00-\\ufe0f\\uffa0\\ufff0-\\ufff8\\ufffc\\ufffe\\uffff\\u{e0000}-\\u{e0fff}\\p{Co}";
const REFUSED = "\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}";

/** Writes each character a person cannot see as a code, in the form État-major uses (`\ufe0f`), and counts them. */
export function showUnseen(text: string): { readonly text: string; readonly escaped: number } {
  let escaped = 0;
  const shown = text.replace(new RegExp(`(?![${REFUSED}])[${UNSEEN}]`, "gu"), (ch) => {
    escaped += 1;
    const hex = ch.codePointAt(0)!.toString(16);
    return hex.length <= 4 ? `\\u${hex.padStart(4, "0")}` : `\\U${hex.padStart(8, "0")}`;
  });
  return { text: shown, escaped };
}

/** Whether nothing in the text is there without being visible. Line feeds are allowed. */
export const allSeen = (text: string): boolean => !new RegExp(`[${REFUSED}${UNSEEN}]`, "u").test(text.replaceAll("\n", ""));

/** Says that a text on screen holds codes, whether État-major or the plugin wrote them, or null when it holds none. */
export function codesNote(what: string, text: string): string | null {
  const count = text.match(/\\u[0-9a-f]{4}|\\U[0-9a-f]{8}/g)?.length ?? 0;
  return count === 0 ? null
    : `${what} holds ${count} ${count === 1 ? "code" : "codes"} such as \\ufe0f, in place of characters that cannot be seen. Copying or sending keeps them as shown. Emoji and some scripts use such characters, but they can also hide text.`;
}
