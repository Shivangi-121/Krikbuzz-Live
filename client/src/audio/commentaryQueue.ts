export type CricketAudioEventType =
  | 'DOT'
  | 'SINGLE'
  | 'DOUBLE'
  | 'TRIPLE'
  | 'FOUR'
  | 'SIX'
  | 'WICKET'
  | 'WIDE'
  | 'NO_BALL'
  | 'MAIDEN'
  | 'FIFTY'
  | 'CENTURY'
  | 'INNINGS_END'
  | 'MATCH_WIN';

export type AudioPriority = 'low' | 'normal' | 'high';

export interface CommentaryQueueItem {
  eventKey: string;
  text: string;
  type: CricketAudioEventType;
  priority: AudioPriority;
  language?: 'en' | 'hi';
}

export function getEventPriority(type: CricketAudioEventType): AudioPriority {
  if (
    type === 'WICKET' ||
    type === 'SIX' ||
    type === 'MATCH_WIN' ||
    type === 'CENTURY'
  ) {
    return 'high';
  }
  if (type === 'FOUR' || type === 'FIFTY' || type === 'INNINGS_END' || type === 'MAIDEN') {
    return 'normal';
  }
  return 'low';
}

/**
 * Pure priority & deduplication queue for spoken commentary and SFX.
 * - Never enqueues the same `eventKey` twice (safe across reconnects/re-renders).
 * - High-priority events (WICKET, SIX, MATCH_WIN, CENTURY) jump ahead of low-priority items.
 */
export class CommentaryPriorityQueue {
  private readonly seenKeys = new Set<string>();
  private readonly items: CommentaryQueueItem[] = [];

  public hasPlayed(eventKey: string): boolean {
    return this.seenKeys.has(eventKey);
  }

  public enqueue(item: CommentaryQueueItem): boolean {
    if (this.seenKeys.has(item.eventKey)) {
      return false;
    }
    this.seenKeys.add(item.eventKey);

    if (item.priority === 'high') {
      // Place immediately at the front (drop stale low-priority backlog if huge)
      this.items.unshift(item);
      if (this.items.length > 6) {
        this.items.length = 6;
      }
    } else if (item.priority === 'normal') {
      const firstLow = this.items.findIndex((i) => i.priority === 'low');
      if (firstLow === -1) {
        this.items.push(item);
      } else {
        this.items.splice(firstLow, 0, item);
      }
    } else {
      this.items.push(item);
    }

    return true;
  }

  public dequeue(): CommentaryQueueItem | undefined {
    return this.items.shift();
  }

  public clear(): void {
    this.items.length = 0;
  }

  public reset(): void {
    this.items.length = 0;
    this.seenKeys.clear();
  }

  public get length(): number {
    return this.items.length;
  }
}
