import { R2ObjectStorage } from './r2-object-storage';

type SentCommand = { input: Record<string, unknown> };

const commands = (send: jest.Mock): SentCommand[] =>
  (send.mock.calls as unknown[][]).map((call) => call[0] as SentCommand);

describe('R2ObjectStorage', () => {
  it('pagina ListObjectsV2 y suma Size', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce({
        Contents: [
          { Key: 'a', Size: 10 },
          { Key: 'b', Size: 20 },
        ],
        IsTruncated: true,
        NextContinuationToken: 't1',
      })
      .mockResolvedValueOnce({
        Contents: [{ Key: 'c', Size: 5 }],
        IsTruncated: false,
      });
    const storage = new R2ObjectStorage({ send } as never, 'bucket');

    await expect(storage.usage()).resolves.toEqual({
      objectCount: 3,
      bytes: 35,
    });
    const sent = commands(send);
    expect(sent[0].input).toMatchObject({ Bucket: 'bucket', MaxKeys: 1000 });
    expect(sent[1].input).toMatchObject({ ContinuationToken: 't1' });
  });

  it('mide un prefijo concreto para la cuota de entregas', async () => {
    const send = jest.fn().mockResolvedValue({
      Contents: [{ Key: 'deliveries/a', Size: 12 }],
      IsTruncated: false,
    });
    const storage = new R2ObjectStorage({ send } as never, 'bucket');

    await expect(storage.usage('deliveries/')).resolves.toEqual({
      objectCount: 1,
      bytes: 12,
    });
    expect(commands(send)[0].input).toMatchObject({
      Bucket: 'bucket',
      MaxKeys: 1000,
      Prefix: 'deliveries/',
    });
  });

  it('no envía Prefix cuando mide el bucket completo', async () => {
    const send = jest.fn().mockResolvedValue({
      Contents: [],
      IsTruncated: false,
    });
    const storage = new R2ObjectStorage({ send } as never, 'bucket');

    await storage.usage();
    expect(commands(send)[0].input).not.toHaveProperty('Prefix');
  });

  it('falla cerrado si la paginación queda truncada sin token', async () => {
    const storage = new R2ObjectStorage(
      {
        send: jest.fn().mockResolvedValue({
          Contents: [],
          IsTruncated: true,
        }),
      } as never,
      'bucket',
    );
    await expect(storage.usage()).rejects.toThrow(/continuation/i);
  });

  it('R2 put/get/delete usan los comandos correctos y get devuelve null si no existe', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        Body: {
          transformToByteArray: () => Promise.resolve(new Uint8Array([1, 2])),
        },
        ContentType: 'application/json',
        Metadata: { 'expires-at': '2026-12-23T00:00:00.000Z' },
      })
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(
        Object.assign(new Error('missing'), { name: 'NoSuchKey' }),
      );
    const storage = new R2ObjectStorage({ send } as never, 'bucket');

    await storage.put('catalogs/a.json', Buffer.from([1]), 'application/json', {
      'expires-at': '2026-12-23T00:00:00.000Z',
    });
    const sent = commands(send);
    expect(sent[0].input).toMatchObject({
      Bucket: 'bucket',
      Key: 'catalogs/a.json',
      ContentType: 'application/json',
      Metadata: { 'expires-at': '2026-12-23T00:00:00.000Z' },
      StorageClass: 'STANDARD',
    });

    const object = await storage.get('catalogs/a.json');
    expect(object?.body).toEqual(Buffer.from([1, 2]));
    expect(object?.contentType).toBe('application/json');
    expect(object?.metadata).toEqual({
      'expires-at': '2026-12-23T00:00:00.000Z',
    });

    await storage.delete('catalogs/a.json');
    expect(commands(send)[2].input).toMatchObject({
      Bucket: 'bucket',
      Key: 'catalogs/a.json',
    });

    await expect(storage.get('missing')).resolves.toBeNull();
  });

  it('ping usa HeadBucket y close destruye el cliente', async () => {
    const send = jest.fn().mockResolvedValue({});
    const destroy = jest.fn();
    const storage = new R2ObjectStorage({ send, destroy } as never, 'bucket');
    await storage.ping();
    expect(commands(send)[0].input).toEqual({ Bucket: 'bucket' });
    await storage.close();
    expect(destroy).toHaveBeenCalled();
  });
});
