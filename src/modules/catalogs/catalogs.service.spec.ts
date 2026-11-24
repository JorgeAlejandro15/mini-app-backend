import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { Clock } from '../../common/clock/clock';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { ObjectStorage } from '../../infrastructure/storage/object-storage.port';
import { StorageCapacityPort } from '../../infrastructure/storage/storage-capacity.port';
import {
  PaymentStore,
  PublishedCatalogRecord,
} from '../payments/payment.store';
import { PermissionPayload } from '../payments/permission.types';
import { validate } from './catalog.dto';
import { PublishedCatalog } from './catalog.types';
import { CatalogsService } from './catalogs.service';

class FakeClock extends Clock {
  constructor(private current: Date) {
    super();
  }

  now(): Date {
    return this.current;
  }

  setNow(value: string): void {
    this.current = new Date(value);
  }
}

const config = {
  value: loadConfiguration({
    NODE_ENV: 'test',
    PERMISSION_SECRET: 'x'.repeat(32),
    PUBLIC_CATALOG_BASE_URL: 'http://localhost:5173/catalogo',
  }),
} as AppConfigService;

const validCatalog = {
  businessName: 'Panadería La Espiga',
  currency: 'USD',
  categories: ['Panes'],
  products: [{ name: 'Pan', price: '3.50', category: 'Panes' }],
};

function permissionWith(
  overrides: { jti?: string; days?: number; grantExpiresAt?: string } = {},
): PermissionPayload {
  const {
    jti = 'order-1',
    days = 30,
    grantExpiresAt = '2026-11-30T12:00:00.000Z',
  } = overrides;
  return {
    sub: jti,
    jti,
    productId: 'catalog-30d',
    grants: [{ type: 'catalog:publish', days, expiresAt: grantExpiresAt }],
    iat: 1,
    exp: 2,
    iss: 'qvatools',
    aud: 'qvatools-permission',
  };
}

const setup = async () => {
  const clock = new FakeClock(new Date('2026-11-23T12:00:00.000Z'));
  const published = new Map<string, PublishedCatalogRecord>();
  const store = {
    published,
    getPublishedCatalog: jest.fn((jti: string) =>
      Promise.resolve(published.get(jti) ?? null),
    ),
    acquireLock: jest.fn(() => Promise.resolve('lock-token')),
    releaseLock: jest.fn(() => Promise.resolve(undefined)),
    savePublishedCatalog: jest.fn(
      (jti: string, record: PublishedCatalogRecord) => {
        const existing = published.get(jti);
        if (existing) {
          return Promise.resolve({ record: existing, created: false });
        }
        published.set(jti, record);
        return Promise.resolve({ record, created: true });
      },
    ),
  };
  const storage = {
    get: jest.fn(() => Promise.resolve(null)),
    put: jest.fn((_key: string, body: Buffer) => {
      storage.lastBody = body;
      return Promise.resolve();
    }),
    delete: jest.fn(() => Promise.resolve(undefined)),
    lastBody: Buffer.alloc(0),
  };
  const capacityAssert = jest.fn().mockResolvedValue({ status: 'ok' });
  const capacity = {
    assertCanStore: capacityAssert,
  } as unknown as StorageCapacityPort;
  const logger = { event: jest.fn() } as unknown as AppLogger;
  const service = new CatalogsService(
    store as unknown as PaymentStore,
    storage as unknown as ObjectStorage,
    capacity,
    config,
    clock,
    logger,
  );
  return {
    service,
    store,
    storage,
    capacity,
    capacityAssert,
    published,
    clock,
    logger,
    dto: await validate(validCatalog),
    permission: permissionWith(),
  };
};

describe('CatalogsService.publish', () => {
  it('publica y escribe el wrapper con caducidad desde la publicación', async () => {
    const { service, store, storage, dto, permission } = await setup();

    const result = await service.publish(
      dto,
      permissionWith({
        days: 30,
        grantExpiresAt: '2026-11-30T12:00:00.000Z',
      }),
    );

    expect(result.statusCode).toBe(201);
    expect(result.expiresAt).toBe('2026-12-23T12:00:00.000Z');
    expect(storage.put).toHaveBeenCalledWith(
      expect.stringMatching(/^catalogs\/[A-Za-z0-9_-]{22}\.json$/),
      expect.any(Buffer),
      'application/json; charset=utf-8',
      expect.objectContaining({ 'expires-at': '2026-12-23T12:00:00.000Z' }),
    );
    const body: unknown = JSON.parse(storage.lastBody.toString());
    expect(body).toMatchObject({
      schemaVersion: 1,
      slug: result.slug,
      expiresAt: result.expiresAt,
    });
    const [savedJti, savedRecord, savedTtl] = (
      store.savePublishedCatalog as jest.Mock
    ).mock.calls[0] as [string, PublishedCatalogRecord, number];
    expect(savedJti).toBe('order-1');
    expect(savedRecord.slug).toBe(result.slug);
    expect(typeof savedRecord.catalogHash).toBe('string');
    expect(savedTtl).toBe(7 * 24 * 60 * 60);
    expect(permission.jti).toBe('order-1');
  });

  it('un reintento con el mismo hash devuelve 200 y no sube otro objeto', async () => {
    const { service, store, storage, dto } = await setup();
    await service.publish(dto, permissionWith());
    const first = store.published.get('order-1')!;
    storage.put.mockClear();
    const reordered = await validate({
      products: validCatalog.products,
      categories: validCatalog.categories,
      currency: validCatalog.currency,
      businessName: validCatalog.businessName,
    });

    const again = await service.publish(reordered, permissionWith());

    expect(again.statusCode).toBe(200);
    expect(again.slug).toBe(first.slug);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('el mismo permiso con otro catálogo lanza PERMISSION_ALREADY_USED', async () => {
    const { service, dto } = await setup();
    await service.publish(dto, permissionWith());

    await expect(
      service.publish(
        await validate({ ...validCatalog, businessName: 'Otro' }),
        permissionWith(),
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_ALREADY_USED' });
  });

  it('rechaza un permiso sin días de catálogo', async () => {
    const { service, dto } = await setup();
    const withoutDays = permissionWith();
    withoutDays.grants = [
      { type: 'catalog:publish', expiresAt: '2026-11-30T12:00:00.000Z' },
    ];

    await expect(service.publish(dto, withoutDays)).rejects.toMatchObject({
      code: 'PERMISSION_INVALID',
    });
  });

  it('si el lock está tomado lanza REQUEST_IN_PROGRESS sin subir nada', async () => {
    const { service, store, storage, dto, permission } = await setup();
    store.acquireLock.mockResolvedValue(null);

    await expect(service.publish(dto, permission)).rejects.toMatchObject({
      code: 'REQUEST_IN_PROGRESS',
      retryAfterSeconds: 2,
    });
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('si falla la subida no consume el permiso y libera el lock', async () => {
    const { service, store, storage, dto, permission } = await setup();
    storage.put.mockRejectedValue(new Error('R2 down'));

    await expect(service.publish(dto, permission)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(store.savePublishedCatalog).not.toHaveBeenCalled();
    expect(store.releaseLock).toHaveBeenCalled();
  });

  it('si no hay capacidad no sube ni consume el permiso', async () => {
    const { service, store, storage, capacityAssert, dto, permission } =
      await setup();
    capacityAssert.mockRejectedValueOnce(
      new AppError('STORAGE_CAPACITY_EXCEEDED'),
    );

    await expect(service.publish(dto, permission)).rejects.toMatchObject({
      code: 'STORAGE_CAPACITY_EXCEEDED',
    });
    expect(capacityAssert).toHaveBeenCalledWith(expect.any(Number));
    expect(storage.put).not.toHaveBeenCalled();
    expect(store.savePublishedCatalog).not.toHaveBeenCalled();
    expect(store.releaseLock).toHaveBeenCalled();
  });

  it('si falla el registro borra el objeto best-effort y devuelve 503', async () => {
    const { service, store, storage, dto, permission } = await setup();
    store.savePublishedCatalog.mockRejectedValue(new Error('redis down'));

    await expect(service.publish(dto, permission)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(storage.delete).toHaveBeenCalled();
    expect(store.releaseLock).toHaveBeenCalled();
  });

  it('si Redis falla al leer el registro no sube nada', async () => {
    const { service, store, storage, dto, permission } = await setup();
    store.getPublishedCatalog.mockRejectedValue(new Error('redis down'));

    await expect(service.publish(dto, permission)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('si el registro aparece tras el lock, gana la regla de hash sin subir ni borrar', async () => {
    const { service, store, storage, dto, permission } = await setup();
    const first = await service.publish(dto, permission);
    const record = store.published.get('order-1')!;
    storage.put.mockClear();
    storage.delete.mockClear();
    store.getPublishedCatalog
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(record);

    const again = await service.publish(dto, permission);

    expect(again.statusCode).toBe(200);
    expect(again.slug).toBe(first.slug);
    expect(storage.put).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('si otro publicador gana el registro se borra el huérfano', async () => {
    const { service, store, storage, dto, permission } = await setup();
    const winner: PublishedCatalogRecord = {
      slug: 'W'.repeat(22),
      publicUrl: 'http://localhost:5173/catalogo/' + 'W'.repeat(22),
      expiresAt: '2026-12-23T12:00:00.000Z',
      catalogHash: 'otro-hash',
    };
    store.savePublishedCatalog.mockResolvedValueOnce({
      record: winner,
      created: false,
    });

    await expect(service.publish(dto, permission)).rejects.toMatchObject({
      code: 'PERMISSION_ALREADY_USED',
    });
    expect(storage.delete).toHaveBeenCalled();
    expect(store.releaseLock).toHaveBeenCalled();
  });
});

describe('CatalogsService.getBySlug', () => {
  const objectWith = (
    overrides: Partial<PublishedCatalog>,
  ): PublishedCatalog => ({
    schemaVersion: 1,
    slug: 'A'.repeat(22),
    publishedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    catalog: {
      businessName: 'Panadería La Espiga',
      currency: 'USD',
      products: [{ name: 'Pan', price: '3.50' }],
    },
    ...overrides,
  });

  it('un slug con formato inválido lanza CATALOG_NOT_FOUND sin leer R2', async () => {
    const { service, storage } = await setup();

    await expect(service.getBySlug('../../etc/passwd')).rejects.toMatchObject({
      code: 'CATALOG_NOT_FOUND',
    });
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('un objeto inexistente lanza CATALOG_NOT_FOUND', async () => {
    const { service } = await setup();

    await expect(service.getBySlug('A'.repeat(22))).rejects.toMatchObject({
      code: 'CATALOG_NOT_FOUND',
    });
  });

  it('un objeto caducado lanza CATALOG_EXPIRED', async () => {
    const { service, storage, clock } = await setup();
    storage.get.mockResolvedValue({
      body: Buffer.from(
        JSON.stringify(objectWith({ expiresAt: '2026-01-01T00:00:00.000Z' })),
      ),
    });
    clock.setNow('2026-01-02T00:00:00.000Z');

    await expect(service.getBySlug('A'.repeat(22))).rejects.toMatchObject({
      code: 'CATALOG_EXPIRED',
    });
  });

  it('devuelve el wrapper congelado sin transformarlo', async () => {
    const { service, storage } = await setup();
    const published = objectWith({});
    storage.get.mockResolvedValue({
      body: Buffer.from(JSON.stringify(published)),
      contentType: 'application/json; charset=utf-8',
    });

    await expect(service.getBySlug('A'.repeat(22))).resolves.toEqual(published);
  });

  it('un objeto corrupto no filtra detalles y se trata como no encontrado', async () => {
    const { service, storage, logger } = await setup();
    storage.get.mockResolvedValue({
      body: Buffer.from('{no-json'),
      contentType: 'application/json',
    });

    await expect(service.getBySlug('A'.repeat(22))).rejects.toMatchObject({
      code: 'CATALOG_NOT_FOUND',
    });
    const calls = (logger.event as jest.Mock).mock.calls as Array<
      [string, string, Record<string, unknown>]
    >;
    expect(
      calls.some(
        ([level, event]) =>
          level === 'error' && event === 'catalog.get.invalid',
      ),
    ).toBe(true);
  });

  it('un fallo de R2 se traduce a SERVICE_UNAVAILABLE', async () => {
    const { service, storage } = await setup();
    storage.get.mockRejectedValue(new Error('S3 timeout'));

    await expect(service.getBySlug('A'.repeat(22))).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
  });
});
