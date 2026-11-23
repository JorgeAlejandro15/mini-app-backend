import {
  CreateInvoiceInput,
  CreatedInvoice,
  QvaPayTransaction,
} from './qvapay.types';

export interface QvaPayClient {
  createInvoice(input: CreateInvoiceInput): Promise<CreatedInvoice>;
  getTransaction(transactionUuid: string): Promise<QvaPayTransaction>;
}

export const QVAPAY_CLIENT = Symbol('QVAPAY_CLIENT');
