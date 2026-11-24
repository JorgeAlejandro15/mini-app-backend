import { createHash } from 'node:crypto';
import { Catalog, CatalogProduct } from './catalog.types';

export class CatalogNormalizer {
  normalize(catalog: Catalog): Catalog {
    return {
      businessName: catalog.businessName,
      ...(catalog.description !== undefined
        ? { description: catalog.description }
        : {}),
      currency: catalog.currency,
      ...(catalog.contactWhatsapp !== undefined
        ? { contactWhatsapp: catalog.contactWhatsapp }
        : {}),
      ...(catalog.categories !== undefined
        ? { categories: [...catalog.categories] }
        : {}),
      products: catalog.products.map((product) =>
        this.normalizeProduct(product),
      ),
    };
  }

  hash(catalog: Catalog): string {
    return createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
  }

  private normalizeProduct(product: CatalogProduct): CatalogProduct {
    return {
      ...(product.id !== undefined ? { id: product.id } : {}),
      name: product.name,
      ...(product.description !== undefined
        ? { description: product.description }
        : {}),
      price: Number(product.price).toFixed(2),
      ...(product.category !== undefined ? { category: product.category } : {}),
      ...(product.image !== undefined ? { image: product.image } : {}),
    };
  }
}
