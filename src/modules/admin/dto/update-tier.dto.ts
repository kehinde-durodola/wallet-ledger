import { ApiProperty } from '@nestjs/swagger';
import { WalletTier } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UpdateWalletTierDto {
  @ApiProperty({ enum: WalletTier, example: WalletTier.TIER_2 })
  @IsEnum(WalletTier)
  tier: WalletTier;

  @ApiProperty({ example: 'Upgraded to Tier 2 for higher transfer limits' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
