/**
 * Splits a participant name into at most two lines: between parts of a qualified name first,
 * between words of a CamelCase name when a part alone is too long.
 */
export function participantLines(label: string, max = 22) {
  if (label.length <= max) return [label];
  const words = label
    .split(/(?<=[._()\s-])/)
    .flatMap((part) => (part.length > max ? part.split(/(?<=[a-z0-9])(?=[A-Z])/) : [part]))
    .flatMap((word) => word.match(new RegExp(`.{1,${max}}`, 'g')) ?? []);
  const lines: string[] = [];
  for (const word of words)
    if (lines.length && lines.at(-1)!.length + word.length <= max) lines[lines.length - 1] += word;
    else lines.push(word);
  return lines.length > 2 ? [lines[0], `${lines[1].slice(0, max - 1)}…`] : lines;
}
