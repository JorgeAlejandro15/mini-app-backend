import { CatalogNormalizer } from './catalog-normalizer';

const normalizer = new CatalogNormalizer();

const minimal = {
  businessName: 'Panadería La Espiga',
  currency: 'USD',
  products: [{ name: 'Pan', price: '3.50' }],
};

describe('CatalogNormalizer', () => {
  it('normaliza con orden fijo y omite opcionales ausentes', () => {
    const normalized = normalizer.normalize(minimal);

    expect(Object.keys(normalized)).toEqual([
      'businessName',
      'currency',
      'products',
    ]);
    expect(normalized).not.toHaveProperty('description');
    expect(normalized).not.toHaveProperty('contactWhatsapp');
  });

  it('normaliza price a dos cifras decimales', () => {
    const normalized = normalizer.normalize({
      ...minimal,
      products: [{ name: 'Pan', price: '3.5' }],
    });

    expect(normalized.products[0].price).toBe('3.50');
  });

  it('el mismo catálogo con distinto orden de claves produce el mismo hash', () => {
    const a = normalizer.normalize({
      businessName: 'Negocio',
      currency: 'USD',
      categories: ['Panes'],
      products: [
        { name: 'Pan', price: '3.50', category: 'Panes' },
        { name: 'Croissant', price: '2.00', category: 'Panes' },
      ],
    });
    const b = normalizer.normalize({
      products: [
        { price: '3.50', category: 'Panes', name: 'Pan' },
        { category: 'Panes', price: '2.00', name: 'Croissant' },
      ],
      categories: ['Panes'],
      currency: 'USD',
      businessName: 'Negocio',
    });

    expect(normalizer.hash(a)).toBe(normalizer.hash(b));
  });

  it('un cambio de precio cambia el hash', () => {
    const a = normalizer.normalize(minimal);
    const b = normalizer.normalize({
      ...minimal,
      products: [{ name: 'Pan', price: '4.00' }],
    });

    expect(normalizer.hash(a)).not.toBe(normalizer.hash(b));
  });
});
