import { randomBytes, randomInt } from 'crypto';

export function generateTransactionReference(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = randomBytes(4).toString('hex').toUpperCase();
  return `TXN-${datePart}-${randomPart}`;
}

export function generateAccountNumber(): string {
  const suffix = randomInt(0, 100_000_000).toString().padStart(8, '0');
  return `30${suffix}`;
}
