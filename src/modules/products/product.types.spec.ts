import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { requiresCatalogStorage } from './product.types';
import { ProductsService } from './products.service';

const config = {
  value: loadConfiguration({
    NODE_ENV: 'test',
    PERMISSION_SECRET: 'x'.repeat(32),
  }),
} as AppConfigService;

const service = new ProductsService(config);

const requires = (productId: string): boolean =>
  requiresCatalogStorage(service.getById(productId));

describe('requiresCatalogStorage', () => {
  it('es verdadero para los productos que incluyen catálogo', () => {
    expect(requires('catalog-30d')).toBe(true);
    expect(requires('catalog-90d')).toBe(true);
    expect(requires('entrepreneur-pack')).toBe(true);
  });

  it('es falso para calculadora, cotizaciones y pack de cotizaciones', () => {
    expect(requires('calculator')).toBe(false);
    expect(requires('quote')).toBe(false);
    expect(requires('quote-pack-5')).toBe(false);
  });
});
