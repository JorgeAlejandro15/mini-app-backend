import { MemoryKeyValueStore } from './memory-key-value-store';

class FakeClock {
  constructor(private current: Date) {}

  now(): Date {
    return this.current;
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

describe('MemoryKeyValueStore', () => {
  it('expires values using the injected clock', async () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00Z'));
    const store = new MemoryKeyValueStore(clock);

    await store.set('k', { a: 1 }, 60);
    expect(await store.get('k')).toEqual({ a: 1 });
    clock.advanceSeconds(61);
    expect(await store.get('k')).toBeNull();
  });

  it('setIfAbsent returns the existing value', async () => {
    const store = new MemoryKeyValueStore(new FakeClock(new Date()));

    expect(await store.setIfAbsent('k', 'first', 60)).toBeNull();
    expect(await store.setIfAbsent('k', 'second', 60)).toBe('first');
  });

  it('deleteIfValue only deletes when the value matches', async () => {
    const store = new MemoryKeyValueStore(new FakeClock(new Date()));

    await store.set('k', 'first', 60);
    await store.deleteIfValue('k', 'second');
    expect(await store.get('k')).toBe('first');

    await store.deleteIfValue('k', 'first');
    expect(await store.get('k')).toBeNull();
  });

  it('releaseLock only deletes when the token matches', async () => {
    const store = new MemoryKeyValueStore(new FakeClock(new Date()));
    const token = await store.acquireLock('lock', 1000);

    await store.releaseLock('lock', 'otro');
    expect(await store.exists('lock')).toBe(true);
    await store.releaseLock('lock', token!);
    expect(await store.exists('lock')).toBe(false);
  });
});
