import { AppError } from '../errors/app-error';

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

export function parseMoneyToCents(value: string | number): number {
  const raw = typeof value === 'number' ? String(value) : value;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    throw new AppError('BAD_REQUEST', {
      message: 'El importe no tiene un formato válido.',
    });
  }
  const [integer, decimals = ''] = raw.split('.');
  return Number(integer) * 100 + Number(decimals.padEnd(2, '0'));
}
