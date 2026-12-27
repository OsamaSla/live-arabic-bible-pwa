/**
 * Cheap script-based language inference for auto-detect sessions after STT.
 * Arabic and Hebrew have distinct scripts; Latin-script languages are left to
 * the translator's auto-detection (cannot tell en/de/fr apart reliably by script).
 */
export function inferLanguageFromScript(text: string): 'ar' | 'he' | undefined {
  let arabic = 0;
  let hebrew = 0;
  let other = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (
      (cp >= 0x0600 && cp <= 0x06ff) ||
      (cp >= 0x0750 && cp <= 0x077f) ||
      (cp >= 0x08a0 && cp <= 0x08ff) ||
      (cp >= 0xfb50 && cp <= 0xfdff) ||
      (cp >= 0xfe70 && cp <= 0xfeff)
    ) {
      // Arabic letters; ignore Arabic-Indic digits mostly (letters dominate).
      arabic += 1;
    } else if (cp >= 0x0590 && cp <= 0x05ff) {
      hebrew += 1;
    } else if ((cp >= 0x0041 && cp <= 0x005a) || (cp >= 0x0061 && cp <= 0x007a) || (cp >= 0x00c0 && cp <= 0x024f)) {
      other += 1;
    }
  }
  const total = arabic + hebrew + other;
  if (total === 0) return undefined;
  if (arabic >= 2 && arabic >= other + hebrew && arabic / total >= 0.5) return 'ar';
  if (hebrew >= 2 && hebrew > other + arabic && hebrew / total >= 0.5) return 'he';
  return undefined;
}
