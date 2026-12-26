import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CricketDataScheduler } from '../modules/cricket-data/cricketData.scheduler';
import type { CricketDataService } from '../modules/cricket-data/cricketData.service';
import {
  InMemoryLeaderLeaseStore,
  LeaderElector,
  type LeaderLeaseStore,
} from '../simulator/leaderElection';

describe('CricketDataScheduler distributed leader election (unit)', () => {
  it('ensures only one of two instances polls the provider', async () => {
    const store = new InMemoryLeaderLeaseStore();
    let activeSyncsA = 0;
    let activeSyncsB = 0;

    const serviceA = {
      syncLiveMatches: async () => {
        activeSyncsA++;
      },
    } as unknown as CricketDataService;
    const serviceB = {
      syncLiveMatches: async () => {
        activeSyncsB++;
      },
    } as unknown as CricketDataService;

    const schedulerA = new CricketDataScheduler(serviceA, 5000);
    const schedulerB = new CricketDataScheduler(serviceB, 5000);

    const electorA = new LeaderElector({
      store,
      leaseKey: 'krikbuzz:test:cricket-sync',
      ttlMs: 500,
      ownerId: 'sync-A',
      onAcquire: () => schedulerA.start(),
      onLose: () => schedulerA.stop(),
    });
    const electorB = new LeaderElector({
      store,
      leaseKey: 'krikbuzz:test:cricket-sync',
      ttlMs: 500,
      ownerId: 'sync-B',
      onAcquire: () => schedulerB.start(),
      onLose: () => schedulerB.stop(),
    });

    const [aWon, bWon] = await Promise.all([electorA.tickOnce(), electorB.tickOnce()]);
    assert.equal(aWon !== bWon, true);

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(activeSyncsA + activeSyncsB, 1);

    await electorA.stop();
    await electorB.stop();
    await schedulerA.stop();
    await schedulerB.stop();
  });

  it('stops polling immediately on Redis disconnection and resumes on leadership recovery', async () => {
    let redisDown = false;
    let syncCount = 0;
    const baseStore = new InMemoryLeaderLeaseStore();

    const store: LeaderLeaseStore = {
      tryAcquire: async (k, o, t) => {
        if (redisDown) throw new Error('Redis disconnected');
        return baseStore.tryAcquire(k, o, t);
      },
      tryAcquireWithEpoch: async (k, o, t) => {
        if (redisDown) throw new Error('Redis disconnected');
        return baseStore.tryAcquireWithEpoch(k, o, t);
      },
      fastForwardEpoch: (k, m) => baseStore.fastForwardEpoch(k, m),
      renew: async (k, o, t) => {
        if (redisDown) throw new Error('Redis disconnected');
        return baseStore.renew(k, o, t);
      },
      release: (k, o) => baseStore.release(k, o),
    };

    const service = {
      syncLiveMatches: async () => {
        syncCount++;
      },
    } as unknown as CricketDataService;

    let elector: LeaderElector;
    const scheduler = new CricketDataScheduler(service, 5000, {
      canExecuteSync: () => elector.leader,
    });

    elector = new LeaderElector({
      store,
      leaseKey: 'krikbuzz:test:cricket-sync:recovery',
      ttlMs: 500,
      ownerId: 'sync-A',
      onAcquire: () => scheduler.start(),
      onLose: () => scheduler.stop(),
    });

    assert.equal(await elector.tickOnce(), true);
    assert.equal(scheduler.running, true);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(syncCount, 1);

    // Disconnect Redis -> fail-closed stops scheduler immediately.
    redisDown = true;
    assert.equal(await elector.tickOnce(), false);
    assert.equal(scheduler.running, false);

    // Recover Redis -> reacquire leadership and resume polling cleanly.
    redisDown = false;
    await baseStore.release('krikbuzz:test:cricket-sync:recovery', 'sync-A');
    assert.equal(await elector.tickOnce(), true);
    assert.equal(scheduler.running, true);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(syncCount, 2);

    await elector.stop();
  });

  it('prevents overlapping synchronization jobs when upstream calls are slow', async () => {
    let inFlight = 0;
    let maxConcurrent = 0;

    const service = {
      syncLiveMatches: async () => {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await new Promise((r) => setTimeout(r, 80));
        inFlight--;
      },
    } as unknown as CricketDataService;

    const scheduler = new CricketDataScheduler(service, 20);
    scheduler.start();
    // Attempt duplicate start while active.
    scheduler.start();

    await new Promise((r) => setTimeout(r, 140));
    await scheduler.stop();

    assert.equal(maxConcurrent, 1);
  });
});
