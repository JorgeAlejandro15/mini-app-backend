import { createHmac } from 'node:crypto';
import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppLogger } from '../../common/logging/app-logger.service';
import {
  DELIVERY_MAX_OBJECTS,
  DELIVERY_PREFIX,
} from '../../common/constants/limits';
import type { KeyValueStore } from '../../infrastructure/redis/key-value-store.port';
import type { RedisAvailability } from '../../infrastructure/redis/redis-availability.port';
import type { ObjectStorage } from '../../infrastructure/storage/object-storage.port';
import { DeliveriesService } from './deliveries.service';

class FakeClock extends Clock {
  private current = new Date('2026-12-01T12:00:00.000Z');

  now(): Date {
    return this.current;
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

const SECRET = 'test-permission-secret-0123456789abcdef';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const idPattern = /^[A-Za-z0-9_-]{22}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

const tokenFor = (id: string): string =>
  createHmac('sha256', SECRET).update(`delivery:${id}`).digest('base64url');

const createHarness = (overrides: Record<string, unknown> = {}) => {
  const clock = new FakeClock();
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: SECRET,
      DELIVERY_TTL_SECONDS: '600',
      DELIVERY_MAX_BYTES: String(5 * 1024 * 1024),
      DELIVERY_STORAGE_QUOTA_BYTES: '500000000',
      ...overrides,
    }),
  } as AppConfigService;
  const storage = {
    put: jest.fn().mockResolvedValue(undefined),
    get: jest.fn(),
    delete: jest.fn().mockResolvedValue(undefined),
    usage: jest.fn().mockResolvedValue({ objectCount: 0, bytes: 0 }),
    ping: jest.fn(),
    close: jest.fn(),
  } satisfies { [K in keyof ObjectStorage]: jest.Mock };
  const kv = {
    get: jest.fn(),
    set: jest.fn(),
    setIfAbsent: jest.fn().mockResolvedValue(null),
    delete: jest.fn().mockResolvedValue(undefined),
    deleteIfValue: jest.fn().mockResolvedValue(undefined),
    exists: jest.fn(),
    acquireLock: jest.fn(),
    releaseLock: jest.fn(),
    ping: jest.fn(),
    connect: jest.fn(),
    close: jest.fn(),
  } satisfies { [K in keyof KeyValueStore]: jest.Mock };
  const availability = {
    canAttempt: jest.fn().mockReturnValue(true),
    run: jest.fn(async (operation: () => Promise<unknown>) => operation()),
    markFailure: jest.fn(),
    markSuccess: jest.fn(),
    isOpen: jest.fn().mockReturnValue(false),
    isTransient: jest.fn(
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        (error as { code?: string }).code === 'ECONNRESET',
    ),
  } as unknown as RedisAvailability;
  const logger = { event: jest.fn() } as unknown as AppLogger;
  const service = new DeliveriesService(
    storage,
    kv,
    availability,
    config,
    clock,
    logger,
  );

  return { service, storage, kv, availability, clock, config, logger };
};

const expectCode = async (
  promise: Promise<unknown>,
  code: string,
): Promise<void> => {
  await expect(promise).rejects.toMatchObject({ code });
};

describe('DeliveriesService', () => {
  it('guarda solo el ciphertext con expiración y devuelve id/token', async () => {
    const { service, storage, kv, clock } = createHarness();
    const body = Buffer.from('ciphertext');

    const receipt = await service.create(body);

    expect(receipt.id).toMatch(idPattern);
    expect(receipt.token).toMatch(tokenPattern);
    expect(receipt.token).toBe(tokenFor(receipt.id));
    expect(receipt.expiresAt).toBe(
      new Date(NOW.getTime() + 600_000).toISOString(),
    );
    expect(storage.usage).toHaveBeenCalledWith(DELIVERY_PREFIX);
    expect(storage.put).toHaveBeenCalledTimes(1);
    const [key, storedBody, contentType, metadata] = storage.put.mock
      .calls[0] as [string, Buffer, string, Record<string, string>];
    expect(key).toBe(`${DELIVERY_PREFIX}${receipt.id}`);
    expect(storedBody).toEqual(body);
    expect(contentType).toBe('application/octet-stream');
    expect(metadata).toEqual({ 'expires-at': receipt.expiresAt });
    expect(JSON.stringify(metadata)).not.toContain(receipt.token);
    expect(clock.now()).toEqual(NOW);

    storage.get.mockResolvedValue({
      body,
      contentType: 'application/octet-stream',
      metadata: { 'expires-at': receipt.expiresAt },
    });
    await expect(service.open(receipt.id, receipt.token)).resolves.toEqual({
      body,
    });
    expect(kv.setIfAbsent).toHaveBeenCalledWith(
      `delivery:used:${receipt.id}`,
      expect.any(String),
      600,
    );
    expect(
      (kv.setIfAbsent.mock.calls[0] as [string, string, number])[1],
    ).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('rechaza un cuerpo vacío o que no es Buffer', async () => {
    const { service, storage } = createHarness();

    await expectCode(service.create(Buffer.alloc(0)), 'BAD_REQUEST');
    await expectCode(
      service.create('texto' as unknown as Buffer),
      'BAD_REQUEST',
    );
    expect(storage.usage).not.toHaveBeenCalled();
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('rechaza un ciphertext mayor que el límite sin medir ni escribir', async () => {
    const { service, storage } = createHarness({
      DELIVERY_MAX_BYTES: '65536',
    });

    await expectCode(service.create(Buffer.alloc(65_537)), 'PAYLOAD_TOO_LARGE');
    expect(storage.usage).not.toHaveBeenCalled();
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('bloquea cuando la cuota de bytes está llena', async () => {
    const { service, storage } = createHarness({
      DELIVERY_STORAGE_QUOTA_BYTES: '10000000',
    });
    storage.usage.mockResolvedValue({ objectCount: 1, bytes: 10_000_000 });

    await expectCode(
      service.create(Buffer.from('x')),
      'STORAGE_CAPACITY_EXCEEDED',
    );
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('bloquea cuando hay demasiados objetos efímeros', async () => {
    const { service, storage } = createHarness();
    storage.usage.mockResolvedValue({
      objectCount: DELIVERY_MAX_OBJECTS,
      bytes: 0,
    });

    await expectCode(
      service.create(Buffer.from('x')),
      'STORAGE_CAPACITY_EXCEEDED',
    );
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('falla cerrado si no puede medir la cuota', async () => {
    const { service, storage } = createHarness();
    storage.usage.mockRejectedValue(new Error('r2 down'));

    await expectCode(
      service.create(Buffer.from('x')),
      'STORAGE_CAPACITY_UNAVAILABLE',
    );
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('no revela si un id es válido cuando el token no coincide', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'a'.repeat(22);

    await expectCode(service.open(id, 'b'.repeat(43)), 'DELIVERY_NOT_FOUND');
    await expectCode(service.open(id, undefined), 'DELIVERY_NOT_FOUND');
    await expectCode(
      service.open('corto', tokenFor('corto')),
      'DELIVERY_NOT_FOUND',
    );
    expect(storage.get).not.toHaveBeenCalled();
    expect(kv.setIfAbsent).not.toHaveBeenCalled();
  });

  it('entrega una sola vez y borra el objeto después de leerlo', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'd'.repeat(22);
    const token = tokenFor(id);
    const expiresAt = new Date(NOW.getTime() + 60_000).toISOString();
    storage.get.mockResolvedValue({
      body: Buffer.from('pdf-cifrado'),
      metadata: { 'expires-at': expiresAt },
    });

    await expect(service.open(id, token)).resolves.toEqual({
      body: Buffer.from('pdf-cifrado'),
    });
    expect(kv.setIfAbsent).toHaveBeenCalledWith(
      `delivery:used:${id}`,
      expect.any(String),
      600,
    );
    expect(
      (kv.setIfAbsent.mock.calls[0] as [string, string, number])[1],
    ).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(storage.get).toHaveBeenCalledWith(`${DELIVERY_PREFIX}${id}`);
    expect(storage.delete).toHaveBeenCalledWith(`${DELIVERY_PREFIX}${id}`);

    kv.setIfAbsent.mockResolvedValue('1');
    storage.get.mockClear();
    storage.delete.mockClear();
    await expectCode(service.open(id, token), 'DELIVERY_EXPIRED');
    expect(storage.get).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('rechaza y borra una entrega cuya metadata ya expiró', async () => {
    const { service, storage } = createHarness();
    const id = 'e'.repeat(22);
    storage.get.mockResolvedValue({
      body: Buffer.from('viejo'),
      metadata: { 'expires-at': new Date(NOW.getTime() - 1).toISOString() },
    });

    await expectCode(service.open(id, tokenFor(id)), 'DELIVERY_EXPIRED');
    expect(storage.delete).toHaveBeenCalledWith(`${DELIVERY_PREFIX}${id}`);
  });

  it('falla cerrado si la metadata no declara expiración', async () => {
    const { service, storage } = createHarness();
    const id = 'f'.repeat(22);
    storage.get.mockResolvedValue({ body: Buffer.from('sin ttl') });

    await expectCode(service.open(id, tokenFor(id)), 'DELIVERY_EXPIRED');
    expect(storage.delete).toHaveBeenCalledWith(`${DELIVERY_PREFIX}${id}`);
  });

  it('libera la marca de uso si el objeto ya no existe', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'g'.repeat(22);
    storage.get.mockResolvedValue(null);

    await expectCode(service.open(id, tokenFor(id)), 'DELIVERY_NOT_FOUND');
    const claim = (kv.setIfAbsent.mock.calls[0] as [string, string, number])[1];
    expect(kv.deleteIfValue).toHaveBeenCalledWith(`delivery:used:${id}`, claim);
  });

  it('libera la marca de uso y responde 503 si R2 falla al leer', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'h'.repeat(22);
    storage.get.mockRejectedValue(new Error('r2 down'));

    await expectCode(service.open(id, tokenFor(id)), 'SERVICE_UNAVAILABLE');
    const claim = (kv.setIfAbsent.mock.calls[0] as [string, string, number])[1];
    expect(kv.deleteIfValue).toHaveBeenCalledWith(`delivery:used:${id}`, claim);
  });

  it('responde 503 si Redis no puede reclamar la marca de un solo uso', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'i'.repeat(22);
    kv.setIfAbsent.mockRejectedValue(new Error('redis down'));

    await expectCode(service.open(id, tokenFor(id)), 'SERVICE_UNAVAILABLE');
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('usa la expiración configurada y no guarda el token en el objeto', async () => {
    const { service, storage } = createHarness({
      DELIVERY_TTL_SECONDS: '120',
    });

    const receipt = await service.create(Buffer.from('x'));

    expect(receipt.expiresAt).toBe(
      new Date(NOW.getTime() + 120_000).toISOString(),
    );
    expect(JSON.stringify(storage.put.mock.calls[0])).not.toContain(
      receipt.token,
    );
  });

  it('responde 503 si R2 falla al escribir', async () => {
    const { service, storage } = createHarness();
    storage.put.mockRejectedValue(new Error('r2 down'));

    await expectCode(service.create(Buffer.from('x')), 'SERVICE_UNAVAILABLE');
  });

  it('reconoce su propio claim cuando el reintento devuelve el valor escrito', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'j'.repeat(22);
    kv.setIfAbsent.mockImplementation((_key: string, value: unknown) =>
      Promise.resolve(value),
    );
    storage.get.mockResolvedValue({
      body: Buffer.from('ok'),
      metadata: {
        'expires-at': new Date(NOW.getTime() + 60_000).toISOString(),
      },
    });

    await expect(service.open(id, tokenFor(id))).resolves.toEqual({
      body: Buffer.from('ok'),
    });
    expect(storage.delete).toHaveBeenCalledWith(`${DELIVERY_PREFIX}${id}`);
  });

  it('rechaza una marca ajena sin leer R2', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'k'.repeat(22);
    kv.setIfAbsent.mockResolvedValue('otro-claim');

    await expectCode(service.open(id, tokenFor(id)), 'DELIVERY_EXPIRED');
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('responde 503 con Retry-After 300 si el circuito de Redis está abierto y no lee R2', async () => {
    const { service, storage, kv, availability, logger } = createHarness();
    const id = 'l'.repeat(22);
    jest.spyOn(availability, 'canAttempt').mockReturnValue(false);
    const event = jest.spyOn(logger, 'event');

    await expectCode(service.open(id, tokenFor(id)), 'SERVICE_UNAVAILABLE');
    try {
      await service.open(id, tokenFor(id));
    } catch (error) {
      expect((error as { retryAfterSeconds?: number }).retryAfterSeconds).toBe(
        300,
      );
    }
    expect(storage.get).not.toHaveBeenCalled();
    expect(kv.setIfAbsent).not.toHaveBeenCalled();
    expect(event).toHaveBeenCalledWith(
      'error',
      'delivery.open.failure',
      expect.objectContaining({ reason: 'circuit_open' }),
      'DELIVERIES',
    );
  });

  it('responde 503 y no lee R2 si Redis falla al reclamar el enlace', async () => {
    const { service, storage, kv, logger } = createHarness();
    const id = 'm'.repeat(22);
    kv.setIfAbsent.mockRejectedValue(
      Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
    );
    const event = jest.spyOn(logger, 'event');

    await expectCode(service.open(id, tokenFor(id)), 'SERVICE_UNAVAILABLE');
    try {
      await service.open(id, tokenFor(id));
    } catch (error) {
      expect((error as { retryAfterSeconds?: number }).retryAfterSeconds).toBe(
        300,
      );
    }
    expect(storage.get).not.toHaveBeenCalled();
    expect(kv.deleteIfValue).not.toHaveBeenCalled();
    expect(event).toHaveBeenCalledWith(
      'error',
      'delivery.open.failure',
      expect.objectContaining({ reason: 'redis_unavailable' }),
      'DELIVERIES',
    );
  });

  it('no borra el objeto si el claim no se pudo validar, de modo que un reintento sano lo entrega una vez', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'n'.repeat(22);
    const body = Buffer.from('una sola vez');
    kv.setIfAbsent
      .mockRejectedValueOnce(
        Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
      )
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('claim-anterior');
    storage.get.mockResolvedValue({
      body,
      metadata: {
        'expires-at': new Date(NOW.getTime() + 60_000).toISOString(),
      },
    });

    await expectCode(service.open(id, tokenFor(id)), 'SERVICE_UNAVAILABLE');
    await expect(service.open(id, tokenFor(id))).resolves.toEqual({ body });
    expect(storage.get).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith(`${DELIVERY_PREFIX}${id}`);
    await expectCode(service.open(id, tokenFor(id)), 'DELIVERY_EXPIRED');
    expect(storage.get).toHaveBeenCalledTimes(1);
  });

  it('falla cerrado ante un error no transitorio de Redis', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'o'.repeat(22);
    kv.setIfAbsent.mockRejectedValue(
      Object.assign(new Error('WRONGTYPE'), { name: 'ReplyError' }),
    );

    await expectCode(service.open(id, tokenFor(id)), 'SERVICE_UNAVAILABLE');
    try {
      await service.open(id, tokenFor(id));
    } catch (error) {
      expect((error as { retryAfterSeconds?: number }).retryAfterSeconds).toBe(
        300,
      );
    }
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('libera el claim propio si R2 falla tras adquirirlo', async () => {
    const { service, storage, kv } = createHarness();
    const id = 'p'.repeat(22);
    storage.get.mockRejectedValue(new Error('r2 down'));

    await expectCode(service.open(id, tokenFor(id)), 'SERVICE_UNAVAILABLE');
    expect(kv.deleteIfValue).toHaveBeenCalledWith(
      `delivery:used:${id}`,
      expect.any(String),
    );
  });
});
