export type WalletTierKey = 'TIER_1' | 'TIER_2' | 'TIER_3';

export interface WalletTierLimit {
  maxBalanceKobo: bigint;
  dailyTransferLimitKobo: bigint;
}

export const WALLET_TIER_LIMITS: Record<WalletTierKey, WalletTierLimit> = {
  TIER_1: {
    maxBalanceKobo: 5_000_000n,
    dailyTransferLimitKobo: 2_000_000n,
  },
  TIER_2: {
    maxBalanceKobo: 50_000_000n,
    dailyTransferLimitKobo: 20_000_000n,
  },
  TIER_3: {
    maxBalanceKobo: 500_000_000n,
    dailyTransferLimitKobo: 100_000_000n,
  },
};
