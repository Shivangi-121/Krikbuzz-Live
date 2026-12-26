import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  InMemoryLeaderLeaseStore,
  LeaderElector,
} from '../simulator/leaderElection';

describe('Phase 2A — Monotonic Fencing Epochs & Immediate Revocation (unit)', () => {
  it('allocates strictly increasing epochs across successive acquisitions', async () => {
    const store = new InMemoryLeaderLeaseStore();
    const e1 = await store.tryAcquireWithEpoch('fence:sim', 'A', 500);
    assert.equal(e1, 1);

    // Concurrent second instance cannot acquire while lease is held.
    assert.equal(await store.tryAcquireWithEpoch('fence:sim', 'B', 500), null);

    // Old owner releases; next owner receives strictly higher epoch.
    assert.equal(await store.release('fence:sim', 'A'), true);
    const e2 = await store.tryAcquireWithEpoch('fence:sim', 'B', 500);
    assert.equal(e2, 2);

    // Independent namespace starts at its own epoch 1.
    const syncE1 = await store.tryAcquireWithEpoch('fence:sync', 'B', 500);
    assert.equal(syncE1, 1);
  });

  it('revokeImmediately clears leadership and epoch and requires fresh acquisition', async () => {
    const store = new InMemoryLeaderLeaseStore();
    let lostReason = '';
    const elector = new LeaderElector({
      store,
      leaseKey: 'fence:revoke',
      ttlMs: 5000,
      ownerId: 'A',
      onAcquire: () => undefined,
      onLose: (reason) => {
        lostReason = reason;
      },
    });

    assert.equal(await elector.tickOnce(), true);
    assert.equal(elector.epoch, 1);
    assert.ok(elector.getFencingContext());

    // Simulate Redis error/reconnecting event -> immediate revocation.
    await elector.revokeImmediately('redis_error');
    assert.equal(elector.leader, false);
    assert.equal(elector.epoch, null);
    assert.equal(elector.getFencingContext(), null);
    assert.equal(lostReason, 'redis_error');

    // Old lease is still held until expiry/release; reconnection cannot restore leadership without re-acquiring.
    assert.equal(await elector.tickOnce(), false);
    assert.equal(elector.leader, false);

    // Once released/expired, fresh acquisition grants a higher epoch.
    await store.release('fence:revoke', 'A');
    assert.equal(await elector.tickOnce(), true);
    assert.equal(elector.leader, true);
    assert.equal(elector.epoch, 2);

    await elector.stop();
  });

  it('old owner cannot release or renew a newer owner lease', async () => {
    const store = new InMemoryLeaderLeaseStore();
    const e1 = await store.tryAcquireWithEpoch('fence:release', 'A', 60);
    assert.equal(e1, 1);
    await new Promise((r) => setTimeout(r, 80));

    const e2 = await store.tryAcquireWithEpoch('fence:release', 'B', 5000);
    assert.equal(e2, 2);

    assert.equal(await store.renew('fence:release', 'A', 5000), false);
    assert.equal(await store.release('fence:release', 'A'), false);
    assert.equal(await store.renew('fence:release', 'B', 5000), true);
  });
});
