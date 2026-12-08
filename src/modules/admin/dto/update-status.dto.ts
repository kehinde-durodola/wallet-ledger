import { ApiProperty } from '@nestjs/swagger';
import { WalletStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UpdateUserStatusDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  isActive: boolean;

  @ApiProperty({ example: 'Suspicious account activity' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class UpdateWalletStatusDto {
  @ApiProperty({ enum: WalletStatus, example: WalletStatus.PND })
  @IsEnum(WalletStatus)
  status: WalletStatus;

  @ApiProperty({ example: 'Compliance review hold' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
