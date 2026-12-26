import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CommentaryPriorityQueue, getEventPriority } from './commentaryQueue';

describe('CommentaryPriorityQueue', () => {
  it('prioritizes WICKET and SIX ahead of DOT and SINGLE events', () => {
    const q = new CommentaryPriorityQueue();
    q.enqueue({ eventKey: 'e1', text: 'Dot ball', type: 'DOT', priority: getEventPriority('DOT') });
    q.enqueue({
      eventKey: 'e2',
      text: 'Single taken',
      type: 'SINGLE',
      priority: getEventPriority('SINGLE'),
    });
    q.enqueue({
      eventKey: 'e3',
      text: 'Four runs!',
      type: 'FOUR',
      priority: getEventPriority('FOUR'),
    });
    q.enqueue({
      eventKey: 'e4',
      text: 'WICKET!',
      type: 'WICKET',
      priority: getEventPriority('WICKET'),
    });

    assert.equal(q.dequeue()?.eventKey, 'e4'); // high
    assert.equal(q.dequeue()?.eventKey, 'e3'); // normal
    assert.equal(q.dequeue()?.eventKey, 'e1'); // low FIFO
    assert.equal(q.dequeue()?.eventKey, 'e2'); // low FIFO
  });

  it('deduplicates duplicate event keys (prevents replay on reconnect)', () => {
    const q = new CommentaryPriorityQueue();
    assert.equal(
      q.enqueue({ eventKey: 'demo:5', text: 'Six!', type: 'SIX', priority: 'high' }),
      true
    );
    assert.equal(
      q.enqueue({ eventKey: 'demo:5', text: 'Six!', type: 'SIX', priority: 'high' }),
      false
    );
    assert.equal(q.length, 1);
    assert.equal(q.hasPlayed('demo:5'), true);
  });

  it('resets cleanly on match replay', () => {
    const q = new CommentaryPriorityQueue();
    q.enqueue({ eventKey: 'demo:1', text: 'One run', type: 'SINGLE', priority: 'low' });
    q.reset();
    assert.equal(q.length, 0);
    assert.equal(q.hasPlayed('demo:1'), false);
    assert.equal(
      q.enqueue({ eventKey: 'demo:1', text: 'One run', type: 'SINGLE', priority: 'low' }),
      true
    );
  });
});
