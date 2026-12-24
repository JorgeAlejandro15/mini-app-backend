import { CATALOG_MAX_BYTES } from '../../common/constants/limits';
import { AppError } from '../../common/errors/app-error';
import { validate } from './catalog.dto';

const validProduct = { name: 'Pan de masa madre', price: '3.50' };

const baseCatalog = {
  businessName: 'Panadería La Espiga',
  description: 'Pan fresco todos los días',
  contactWhatsapp: '+5355555555',
  categories: ['Panes'],
  products: [{ ...validProduct, category: 'Panes' }],
};

const validCatalog = { ...baseCatalog, currency: 'USD' };

describe('CatalogDto validation', () => {
  it('acepta un catálogo válido de 1 producto', async () => {
    const dto = await validate(validCatalog);

    expect(dto.businessName).toBe('Panadería La Espiga');
    expect(dto.products).toHaveLength(1);
    expect(dto.currency).toBe('USD');
  });

  it('aplica USD como moneda por defecto', async () => {
    await expect(validate(baseCatalog)).resolves.toMatchObject({
      currency: 'USD',
    });
  });

  it('rechaza 21 productos, precio con 3 decimales y SVG', async () => {
    await expect(
      validate({
        ...validCatalog,
        products: Array.from({ length: 21 }, () => ({ ...validProduct })),
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    await expect(
      validate({
        ...validCatalog,
        products: [{ ...validProduct, price: '1.234' }],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    await expect(
      validate({
        ...validCatalog,
        products: [
          { ...validProduct, image: 'data:image/svg+xml;base64,AAAA' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('rechaza una categoría de producto que no existe en categories', async () => {
    let caught: unknown;
    try {
      await validate({
        ...validCatalog,
        products: [{ ...validProduct, category: 'Bebidas' }],
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect(
      (caught as AppError).details.some(
        (detail) => detail.field === 'products.0.category',
      ),
    ).toBe(true);
  });

  it('devuelve VALIDATION_ERROR ante productos ausentes, no array o con entradas nulas', async () => {
    for (const products of [
      undefined,
      'x',
      [null],
      [{ ...validProduct, category: 42 }],
    ]) {
      let caught: unknown;
      try {
        await validate({ ...validCatalog, products });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe('VALIDATION_ERROR');
    }
  });

  it('rechaza un catálogo serializado mayor que 5 MiB sin exponer valores', async () => {
    const bigImage = `data:image/jpeg;base64,${'A'.repeat(270_000)}`;
    const products = Array.from({ length: 20 }, () => ({
      ...validProduct,
      image: bigImage,
    }));

    let caught: unknown;
    try {
      await validate({ ...validCatalog, products });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect(caught).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(JSON.stringify((caught as AppError).details)).not.toContain(
      bigImage,
    );
    expect(Buffer.byteLength(JSON.stringify(products), 'utf8')).toBeGreaterThan(
      CATALOG_MAX_BYTES,
    );
  });
});
