export const PRODUCT_IDS = [
  'calculator',
  'catalog-30d',
  'catalog-90d',
  'quote',
  'quote-pack-5',
  'entrepreneur-pack',
] as const;

export type ProductId = (typeof PRODUCT_IDS)[number];

export type GrantType = 'calculator:session' | 'quotes' | 'catalog:publish';

export interface GrantSpec {
  type: GrantType;
  ttlMinutes: number;
  quantity?: number;
  days?: number;
  publishBeforeDays?: number;
}

export interface ProductDefinition {
  id: ProductId;
  name: string;
  description: string;
  priceCents: number;
  currency: 'USD';
  grants: GrantSpec[];
}

export function requiresCatalogStorage(product: ProductDefinition): boolean {
  return product.grants.some((grant) => grant.type === 'catalog:publish');
}
