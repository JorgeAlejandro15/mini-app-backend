import { MemoryObjectStorage } from './memory-object-storage';

describe('MemoryObjectStorage', () => {
  it('guarda, devuelve una copia y borra objetos en memoria', async () => {
    const store = new MemoryObjectStorage();
    const body = Buffer.from('{"a":1}');
    await store.put('catalogs/a.json', body, 'application/json');
    body[0] = 0;
    const object = await store.get('catalogs/a.json');
    expect(object?.body.toString()).toBe('{"a":1}');
    expect(object?.contentType).toBe('application/json');
    await store.delete('catalogs/a.json');
    await expect(store.get('catalogs/a.json')).resolves.toBeNull();
  });

  it('expira en memoria solo si existe metadata expires-at y no borra el objeto', async () => {
    const store = new MemoryObjectStorage();
    await store.put('old', Buffer.alloc(10), 'application/json', {
      'expires-at': '2000-01-01T00:00:00.000Z',
    });
    await store.put('forever', Buffer.alloc(20), 'application/json');
    await expect(store.get('old')).resolves.toBeNull();
    await expect(store.get('forever')).resolves.not.toBeNull();
    await expect(store.usage()).resolves.toEqual({ objectCount: 2, bytes: 30 });
  });

  it('suma bytes y objetos para la capacidad', async () => {
    const store = new MemoryObjectStorage();
    await store.put('a', Buffer.alloc(100), 'application/json');
    await store.put('b', Buffer.alloc(50), 'application/json');
    await store.delete('a');
    await expect(store.usage()).resolves.toEqual({ objectCount: 1, bytes: 50 });
  });

  it('mide solo las claves de un prefijo cuando se indica', async () => {
    const store = new MemoryObjectStorage();
    await store.put(
      'deliveries/a',
      Buffer.alloc(10),
      'application/octet-stream',
    );
    await store.put(
      'deliveries/b',
      Buffer.alloc(20),
      'application/octet-stream',
    );
    await store.put('catalogs/c.json', Buffer.alloc(30), 'application/json');

    await expect(store.usage('deliveries/')).resolves.toEqual({
      objectCount: 2,
      bytes: 30,
    });
  });
});
