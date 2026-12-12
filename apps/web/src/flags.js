const NAMED =
  /\b(?:flag|ctf|htb|thm|picoctf|ductf|pctf|hitcon|defcon|google|dice|corctf|uiuctf|n1ctf|0ctf|plaid|asis|sect|seccon|neverlan|pwnable|linctf|umass|b01lers|idek|glacier|patriotctf|greyhat|flagbot)\{[^{}\n]{3,120}\}/i;

const GENERIC = /\b[A-Za-z][A-Za-z0-9_]{1,29}\{[^{}\n]{4,120}\}/;

export function extractFlag(text) {
  if (!text) return null;
  const trimmed = text.trim();
  if (trimmed.length > 300) return null;
  const named = trimmed.match(NAMED);
  if (named) return named[0];
  const generic = trimmed.match(GENERIC);
  if (generic) return generic[0];
  return null;
}
