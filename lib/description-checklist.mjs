// Ignore blank paragraphs and old empty checkboxes; retain duplicate nonempty tasks.
const itemPattern = /^\s*(?:[-*]\s+)?\[([ xX])\](?:\s+(.*))?\s*$/;
export function readChecklistLine(line) {
  const match = itemPattern.exec(line);
  return match ? { text: (match[2] || '').trimEnd(), done: match[1].toLowerCase() === 'x' } : null;
}
