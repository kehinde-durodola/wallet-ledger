import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class LookupWalletDto {
  @ApiProperty({ example: '3012345678' })
  @Matches(/^\d{10}$/, { message: 'accountNumber must be a 10-digit number' })
  accountNumber: string;
}
