import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { loadConfiguration } from '../../common/config/app.config';
import { ProductsService } from './products.service';

describe('ProductsService', () => {
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
    }),
  } as AppConfigService;
  const service = new ProductsService(config);

  it('returns the default prices', () => {
    expect(
      service.list().find((product) => product.id === 'calculator')?.priceCents,
    ).toBe(19);
    expect(
      service.list().find((product) => product.id === 'catalog-90d')
        ?.priceCents,
    ).toBe(149);
    expect(service.list()).toHaveLength(6);
  });

  it('uses configuration overrides', () => {
    const overridden = {
      value: {
        ...config.value,
        prices: { ...config.value.prices, calculator: 25 },
      },
    } as AppConfigService;

    expect(
      new ProductsService(overridden).getById('calculator').priceCents,
    ).toBe(25);
  });

  it('deriva los textos de la calculadora del TTL configurado', () => {
    const overridden = {
      value: {
        ...config.value,
        permission: { ...config.value.permission, calculatorTtlMinutes: 45 },
      },
    } as AppConfigService;
    const service45 = new ProductsService(overridden);

    expect(service45.getById('calculator').name).toBe('Calculadora (45 min)');
    expect(service45.getById('calculator').description).toBe(
      'Desbloquea la calculadora durante 45 minutos.',
    );
    expect(service45.getById('entrepreneur-pack').description).toBe(
      'Calculadora 45 min, 5 cotizaciones y catálogo de 30 días.',
    );
  });

  it('the entrepreneur pack grants calculator, five quotes and a 30-day catalog', () => {
    const pack = service.getById('entrepreneur-pack');

    expect(pack.grants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'calculator:session', ttlMinutes: 30 }),
        expect.objectContaining({
          type: 'quotes',
          quantity: 5,
          ttlMinutes: 1440,
        }),
        expect.objectContaining({
          type: 'catalog:publish',
          days: 30,
          ttlMinutes: 10080,
          publishBeforeDays: 7,
        }),
      ]),
    );
  });

  it('describe la calculadora como sesión de 30 minutos', () => {
    const p = service.getById('calculator');
    expect(p.name).toBe('Calculadora (30 min)');
    expect(p.description).toBe('Desbloquea la calculadora durante 30 minutos.');
    expect(p.grants[0]?.ttlMinutes).toBe(30);
  });

  it('throws PRODUCT_NOT_FOUND for an unknown id', () => {
    try {
      service.getById('nope');
      throw new Error('Expected PRODUCT_NOT_FOUND');
    } catch (error) {
      expect((error as AppError).code).toBe('PRODUCT_NOT_FOUND');
    }
  });
});
