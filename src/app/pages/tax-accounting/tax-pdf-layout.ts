interface PdfWord {
  str: string; width?: number; height?: number; transform?: number[]; hasEOL?: boolean;
}

/** PDF object order need not be reading order. Rebuild horizontal text by position. */
export function taxPdfTextRows(items: unknown[]): string[] {
  const words = items.filter((item): item is PdfWord => !!item && typeof (item as PdfWord).str === 'string');
  const positioned = words.filter((w) => w.str.trim());
  if (!positioned.length) return [];
  if (!positioned.every((w) => w.transform?.length === 6 && w.transform.every(Number.isFinite) && Number.isFinite(w.width) &&
    Math.abs(w.transform[1]) < 0.01 && Math.abs(w.transform[2]) < 0.01)) {
    const rows: string[] = []; let row = '';
    for (const word of words) { row += word.str + ' '; if (word.hasEOL) { rows.push(row.trimEnd()); row = ''; } }
    if (row) rows.push(row.trimEnd());
    return rows;
  }
  const sorted = positioned.map((word, index) => ({ ...word, index, x: word.transform![4], y: word.transform![5], size: Math.abs(word.height || word.transform![3]) || 10 }))
    .sort((a, b) => b.y - a.y || a.x - b.x || a.index - b.index);
  const rows: { y: number; size: number; words: typeof sorted }[] = [];
  for (const word of sorted) {
    const last = rows.at(-1);
    const tolerance = Math.min(3, Math.max(1, Math.min(last?.size ?? word.size, word.size) * 0.2));
    if (last && Math.abs(last.y - word.y) <= tolerance) last.words.push(word);
    else rows.push({ y: word.y, size: word.size, words: [word] });
  }
  return rows.map((row) => {
    row.words.sort((a, b) => a.x - b.x || a.index - b.index);
    let text = ''; let previous: typeof sorted[number] | undefined;
    for (const word of row.words) {
      const gap = previous ? word.x - (previous.x + previous.width!) : 0;
      const separator = !previous ? '' : gap >= Math.max(8, row.size * 0.9) ? '\t' :
        gap > Math.max(0.7, row.size * 0.12) || /\s$/.test(previous.str) || /^\s/.test(word.str) ? ' ' : '';
      text += separator + word.str.trim(); previous = word;
    }
    return text;
  });
}
