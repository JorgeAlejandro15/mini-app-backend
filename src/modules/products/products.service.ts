import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { GrantSpec, ProductDefinition, ProductId } from './product.types';

@Injectable()
export class ProductsService {
  constructor(private readonly config: AppConfigService) {}

  list(): ProductDefinition[] {
    const prices = this.config.value.prices;
    const permission = this.config.value.permission;
    const calculatorMinutes = permission.calculatorTtlMinutes;
    const publishBeforeDays = Math.round(permission.catalogTtlMinutes / 1440);

    const calculator = (): GrantSpec[] => [
      {
        type: 'calculator:session',
        ttlMinutes: permission.calculatorTtlMinutes,
      },
    ];
    const quotes = (quantity: number): GrantSpec[] => [
      { type: 'quotes', quantity, ttlMinutes: permission.quotesTtlMinutes },
    ];
    const catalog = (days: number): GrantSpec[] => [
      {
        type: 'catalog:publish',
        days,
        ttlMinutes: permission.catalogTtlMinutes,
        publishBeforeDays,
      },
    ];

    return [
      {
        id: 'calculator',
        name: `Calculadora (${calculatorMinutes} min)`,
        description: `Desbloquea la calculadora durante ${calculatorMinutes} minutos.`,
        priceCents: prices.calculator,
        currency: 'USD',
        grants: calculator(),
      },
      {
        id: 'catalog-30d',
        name: 'Catálogo QR (30 días)',
        description: 'Publica un catálogo público con caducidad de 30 días.',
        priceCents: prices.catalog30d,
        currency: 'USD',
        grants: catalog(30),
      },
      {
        id: 'catalog-90d',
        name: 'Catálogo QR (90 días)',
        description: 'Publica un catálogo público con caducidad de 90 días.',
        priceCents: prices.catalog90d,
        currency: 'USD',
        grants: catalog(90),
      },
      {
        id: 'quote',
        name: 'Cotización PDF',
        description: 'Genera una cotización PDF.',
        priceCents: prices.quote,
        currency: 'USD',
        grants: quotes(1),
      },
      {
        id: 'quote-pack-5',
        name: 'Pack de 5 cotizaciones',
        description: 'Genera cinco cotizaciones PDF.',
        priceCents: prices.quotePack5,
        currency: 'USD',
        grants: quotes(5),
      },
      {
        id: 'entrepreneur-pack',
        name: 'Pack Emprendedor',
        description: `Calculadora ${calculatorMinutes} min, 5 cotizaciones y catálogo de 30 días.`,
        priceCents: prices.entrepreneurPack,
        currency: 'USD',
        grants: [...calculator(), ...quotes(5), ...catalog(30)],
      },
    ];
  }

  getById(id: string): ProductDefinition {
    const product = this.list().find(
      (candidate) => candidate.id === (id as ProductId),
    );
    if (!product) throw new AppError('PRODUCT_NOT_FOUND');
    return product;
  }
}
