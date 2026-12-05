/**
 * A preview of longer text: at most `max` characters, cut at the end of a word, with "…" when anything was left out.
 * Notification and message previews were cut mid-word with no sign that more followed ("The matter i") (test report B20).
 */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  // a single very long word is cut where it must be; otherwise at the last whole word
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/, '') + '…';
}
