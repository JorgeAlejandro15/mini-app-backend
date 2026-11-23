import { QvaPayClient } from '../../src/infrastructure/qvapay/qvapay-client.port';
import {
  CreateInvoiceInput,
  CreatedInvoice,
  QvaPayTransaction,
} from '../../src/infrastructure/qvapay/qvapay.types';

export class FakeQvaPayClient implements QvaPayClient {
  readonly calls: CreateInvoiceInput[] = [];
  onCreate?: (input: CreateInvoiceInput) => Promise<void>;

  private nextTransaction?: QvaPayTransaction;
  private counter = 0;

  async createInvoice(input: CreateInvoiceInput): Promise<CreatedInvoice> {
    this.calls.push(input);
    if (this.onCreate) await this.onCreate(input);
    this.counter += 1;
    return {
      transactionUuid: `tx-${this.counter}`,
      payUrl: `https://pay.test/${this.counter}`,
    };
  }

  getTransaction(): Promise<QvaPayTransaction> {
    if (!this.nextTransaction) {
      return Promise.reject(new Error('No next transaction configured'));
    }
    return Promise.resolve(this.nextTransaction);
  }

  setNextTransaction(transaction: QvaPayTransaction): void {
    this.nextTransaction = transaction;
  }
}
