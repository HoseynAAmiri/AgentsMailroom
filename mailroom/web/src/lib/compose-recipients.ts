/** The bus has one primary recipient; additional To recipients are delivered in Cc. */
export function deliveryCc(to: string, additionalTo: string[], cc: string[]): string[] {
  return [...new Set([...additionalTo, ...cc])].filter((id) => id !== to);
}

/** Return the unfinished mention immediately before the caret. */
export function mentionAt(value: string, cursor: number): { start: number; end: number; query: string } | null {
  const match = /(?:^|\s)@([\w.-]*)$/.exec(value.slice(0, cursor));
  return match ? { start: cursor - match[1].length - 1, end: cursor, query: match[1] } : null;
}

/** The bus requires a primary To recipient even when Cc is populated. */
export function hasPrimaryRecipient(to: string): boolean {
  return to.trim().length > 0;
}
