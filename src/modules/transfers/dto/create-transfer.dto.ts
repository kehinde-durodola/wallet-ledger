import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsPositive, IsString, Matches, MaxLength } from 'class-validator';

export class CreateTransferDto {
  @ApiProperty({ example: '3012345678' })
  @Matches(/^\d{10}$/, { message: 'recipientAccountNumber must be a 10-digit number' })
  recipientAccountNumber: string;

  @ApiProperty({ example: 40000, description: 'Amount in Kobo (1 NGN = 100 Kobo)' })
  @IsInt()
  @IsPositive()
  amount: number;

  @ApiPropertyOptional({ example: 'Lunch split' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}
