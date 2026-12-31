/** Conservative characters-per-token ratios for source code (over-estimates on purpose). */
const ASCII_CHARS_PER_TOKEN = 3.2;
const NON_ASCII_CHARS_PER_TOKEN = 1.5;

/** Conservative token estimate for source code, used to size safety budgets. */
export function estimateCodeTokens(code: string): number {
  let nonAscii = 0;
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) > 0x7f) nonAscii += 1;
  }
  return Math.ceil(
    (code.length - nonAscii) / ASCII_CHARS_PER_TOKEN + nonAscii / NON_ASCII_CHARS_PER_TOKEN,
  );
}
