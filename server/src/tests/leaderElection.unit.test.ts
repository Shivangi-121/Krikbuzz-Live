import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  InMemoryLeaderLeaseStore,
  LeaderElector,
  type LeaderLeaseStore,
} from '../simulator/leaderElection';

describe('LeaderElector unit tests', () => {
  it('allows only one of two instances to acquire leadership simultaneously', async () => {
    const store = new InMemoryLeaderLeaseStore();
    let activeSimulators = 0;

    const electorA = new LeaderElector({
      store,
      leaseKey: 'test:leader',
      ttlMs: 500,
      ownerId: 'instance-A',
      onAcquire: () => {
        activeSimulators++;
      },
      onLose: () => {
        activeSimulators--;
      },
    });
    const electorB = new LeaderElector({
      store,
      leaseKey: 'test:leader',
      ttlMs: 500,
      ownerId: 'instance-B',
      onAcquire: () => {
        activeSimulators++;
      },
      onLose: () => {
        activeSimulators--;
      },
    });

    const [aWon, bWon] = await Promise.all([electorA.tickOnce(), electorB.tickOnce()]);
    assert.equal(aWon !== bWon, true);
    assert.equal(activeSimulators, 1);

    await electorA.stop();
    await electorB.stop();
  });

  it('renews lease for owner and prevents non-owner from renewing or releasing', async () => {
    const store = new InMemoryLeaderLeaseStore();
    const acquired = await store.tryAcquire('test:leader', 'owner-1', 200);
    assert.equal(acquired, true);

    assert.equal(await store.renew('test:leader', 'owner-2', 200), false);
    assert.equal(await store.release('test:leader', 'owner-2'), false);
    assert.equal(await store.renew('test:leader', 'owner-1', 200), true);
    assert.equal(await store.release('test:leader', 'owner-1'), true);
  });

  it('transfers leadership to another healthy instance after lease expiry', async () => {
    const store = new InMemoryLeaderLeaseStore();
    let leaderName = 'none';

    const electorA = new LeaderElector({
      store,
      leaseKey: 'test:leader:expiry',
      ttlMs: 80,
      ownerId: 'A',
      onAcquire: () => {
        leaderName = 'A';
      },
      onLose: () => {
        if (leaderName === 'A') leaderName = 'none';
      },
    });
    const electorB = new LeaderElector({
      store,
      leaseKey: 'test:leader:expiry',
      ttlMs: 80,
      ownerId: 'B',
      onAcquire: () => {
        leaderName = 'B';
      },
      onLose: () => {
        if (leaderName === 'B') leaderName = 'none';
      },
    });

    assert.equal(await electorA.tickOnce(), true);
    assert.equal(await electorB.tickOnce(), false);
    assert.equal(leaderName, 'A');

    // Let A's lease expire without renewing.
    await new Promise((r) => setTimeout(r, 110));

    // A fails renewal; B acquires leadership.
    assert.equal(await electorA.tickOnce(), false);
    assert.equal(await electorB.tickOnce(), true);
    assert.equal(leaderName, 'B');

    await electorA.stop();
    await electorB.stop();
  });

  it('fails closed and stops simulation immediately when Redis errors during renewal', async () => {
    let shouldFail = false;
    let simulatorRunning = false;
    const baseStore = new InMemoryLeaderLeaseStore();

    const flakyStore: LeaderLeaseStore = {
      tryAcquire: (k, o, t) => baseStore.tryAcquire(k, o, t),
      tryAcquireWithEpoch: (k, o, t) => baseStore.tryAcquireWithEpoch(k, o, t),
      fastForwardEpoch: (k, m) => baseStore.fastForwardEpoch(k, m),
      renew: async (k, o, t) => {
        if (shouldFail) throw new Error('Redis connection lost');
        return baseStore.renew(k, o, t);
      },
      release: (k, o) => baseStore.release(k, o),
    };

    const elector = new LeaderElector({
      store: flakyStore,
      leaseKey: 'test:leader:failclosed',
      ttlMs: 500,
      ownerId: 'A',
      onAcquire: () => {
        simulatorRunning = true;
      },
      onLose: () => {
        simulatorRunning = false;
      },
    });

    assert.equal(await elector.tickOnce(), true);
    assert.equal(simulatorRunning, true);

    // Simulate Redis disconnect.
    shouldFail = true;
    assert.equal(await elector.tickOnce(), false);
    assert.equal(elector.leader, false);
    assert.equal(simulatorRunning, false);

    await elector.stop();
  });

  it('releases lease safely on graceful shutdown so standby instance takes over', async () => {
    const store = new InMemoryLeaderLeaseStore();
    const electorA = new LeaderElector({
      store,
      leaseKey: 'test:leader:shutdown',
      ttlMs: 5000,
      ownerId: 'A',
      onAcquire: () => undefined,
      onLose: () => undefined,
    });
    const electorB = new LeaderElector({
      store,
      leaseKey: 'test:leader:shutdown',
      ttlMs: 5000,
      ownerId: 'B',
      onAcquire: () => undefined,
      onLose: () => undefined,
    });

    await electorA.start();
    assert.equal(electorA.leader, true);
    assert.equal(await electorB.tickOnce(), false);

    await electorA.stop();
    assert.equal(electorA.leader, false);
    assert.equal(await electorB.tickOnce(), true);

    await electorB.stop();
  });
});
