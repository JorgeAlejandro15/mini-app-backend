export interface CatalogProduct {
  id?: string;
  name: string;
  description?: string;
  price: string;
  category?: string;
  image?: string;
}

export interface Catalog {
  businessName: string;
  description?: string;
  currency: string;
  contactWhatsapp?: string;
  categories?: string[];
  products: CatalogProduct[];
}

export interface PublishedCatalog {
  schemaVersion: 1;
  slug: string;
  publishedAt: string;
  expiresAt: string;
  catalog: Catalog;
}

export interface PublishCatalogResult {
  statusCode: 200 | 201;
  slug: string;
  publicUrl: string;
  expiresAt: string;
}

export interface PublishCatalogResponse {
  slug: string;
  publicUrl: string;
  expiresAt: string;
}
