import type { NormalizedCommentaryEvent } from '../cricketData.types';

/**
 * Deduplicates commentary events by `externalEventId`, preserving chronological order.
 * If two records share the same event ID, the one with non-empty commentary text wins.
 */
export function deduplicateCommentaryEvents(
  events: NormalizedCommentaryEvent[]
): NormalizedCommentaryEvent[] {
  const byId = new Map<string, NormalizedCommentaryEvent>();

  for (const event of events) {
    const existing = byId.get(event.externalEventId);
    if (!existing) {
      byId.set(event.externalEventId, event);
      continue;
    }

    if (!existing.commentary && event.commentary) {
      byId.set(event.externalEventId, event);
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.inningsNumber !== b.inningsNumber) return a.inningsNumber - b.inningsNumber;
    if (a.overNumber !== b.overNumber) return a.overNumber - b.overNumber;
    return a.ballInOver - b.ballInOver;
  });
}
