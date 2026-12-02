import { RedisKeyValueStore } from './redis-key-value-store';

describe('RedisKeyValueStore', () => {
  it('sets JSON with a millisecond TTL and reads it back', async () => {
    const client = {
      set: jest.fn().mockResolvedValue('OK'),
      get: jest.fn().mockResolvedValue('{"a":1}'),
      del: jest.fn(),
      exists: jest.fn(),
      eval: jest.fn(),
      ping: jest.fn().mockResolvedValue('PONG'),
      quit: jest.fn().mockResolvedValue('OK'),
    };
    const store = new RedisKeyValueStore(client, 'qv');

    await store.set('payment:order:1', { a: 1 }, 60);
    expect(client.set).toHaveBeenCalledWith(
      'qv:payment:order:1',
      '{"a":1}',
      'PX',
      60000,
    );
    expect(await store.get('payment:order:1')).toEqual({ a: 1 });
  });

  it('setIfAbsent uses SET NX GET in one command', async () => {
    const client = {
      set: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce('"first"'),
      get: jest.fn(),
      del: jest.fn(),
      exists: jest.fn(),
      eval: jest.fn(),
      ping: jest.fn(),
      quit: jest.fn(),
    };
    const store = new RedisKeyValueStore(client, 'qv');

    expect(await store.setIfAbsent('k', 'first', 60)).toBeNull();
    expect(client.set).toHaveBeenNthCalledWith(
      1,
      'qv:k',
      '"first"',
      'PX',
      60000,
      'NX',
      'GET',
    );

    expect(await store.setIfAbsent('k', 'second', 60)).toBe('first');
    expect(client.get).not.toHaveBeenCalled();
  });

  it('deleteIfValue compares the serialized value before deleting', async () => {
    const client = {
      set: jest.fn(),
      get: jest.fn(),
      del: jest.fn(),
      exists: jest.fn(),
      eval: jest.fn().mockResolvedValue(1),
      ping: jest.fn(),
      quit: jest.fn(),
    };
    const store = new RedisKeyValueStore(client, 'qv');

    await store.deleteIfValue('delivery:used:1', 'claim-1');

    expect(client.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      'qv:delivery:used:1',
      '"claim-1"',
    );
  });

  it('uses eval to release a lock only when the token matches', async () => {
    const client = {
      set: jest.fn().mockResolvedValue('OK'),
      get: jest.fn(),
      del: jest.fn(),
      exists: jest.fn(),
      eval: jest.fn().mockResolvedValue(1),
      ping: jest.fn(),
      quit: jest.fn(),
    };
    const store = new RedisKeyValueStore(client, 'qv');

    await store.releaseLock('lock', 'token-1');
    expect(client.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      'qv:lock',
      'token-1',
    );
  });
});
