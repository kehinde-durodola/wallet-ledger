export function koboToNumber(kobo: bigint): number {
  if (kobo > BigInt(Number.MAX_SAFE_INTEGER) || kobo < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError(`Kobo value ${kobo.toString()} exceeds safe JSON number range`);
  }
  return Number(kobo);
}

export function formatNaira(kobo: bigint): string {
  const isNegative = kobo < 0n;
  const abs = isNegative ? -kobo : kobo;
  const naira = abs / 100n;
  const remainderKobo = abs % 100n;
  const formattedWhole = naira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const paddedKobo = remainderKobo.toString().padStart(2, '0');
  return `${isNegative ? '-' : ''}₦${formattedWhole}.${paddedKobo}`;
}
