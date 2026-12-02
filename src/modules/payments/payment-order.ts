import { GrantSpec, ProductId } from '../products/product.types';

export interface CreatePaymentResponse {
  orderId: string;
  transactionUuid: string;
  amount: string;
  amountCents: number;
  currency: 'USD';
  expiresAt: string;
  payUrl: string;
  status: 'paid' | 'pending';
}

export type PaymentOrderStatus =
  'creating' | 'pending' | 'paid' | 'cancelled' | 'failed' | 'expired';

export interface PaymentOrder {
  orderId: string;
  productId: ProductId;
  amountCents: number;
  currency: 'USD';
  grants: GrantSpec[];
  status: PaymentOrderStatus;
  transactionUuid?: string;
  createdAt: string;
  invoiceExpiresAt: string;
  paidAt?: string;
  permissionExpiresAt?: string;
}
