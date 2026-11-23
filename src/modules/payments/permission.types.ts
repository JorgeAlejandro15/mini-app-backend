import { ProductId } from '../products/product.types';

export type GrantType = 'calculator:session' | 'quotes' | 'catalog:publish';

export interface PermissionGrant {
  type: GrantType;
  expiresAt: string;
  quantity?: number;
  days?: number;
  publishBeforeDays?: number;
}

export interface PermissionPayload {
  sub: string;
  jti: string;
  productId: ProductId;
  grants: PermissionGrant[];
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}
