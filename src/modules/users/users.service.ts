import { BadRequestException, Injectable } from '@nestjs/common';
import {
  InvalidCredentialsException,
  ResourceNotFoundException,
} from '../../common/exceptions/domain.exceptions';
import { comparePassword, hashPassword } from '../../common/utils/password.util';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new ResourceNotFoundException('User not found');
    }

    return user;
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<{ message: string }> {
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must be different from your current password');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      throw new ResourceNotFoundException('User not found');
    }

    const matches = await comparePassword(dto.currentPassword, user.passwordHash);
    if (!matches) {
      throw new InvalidCredentialsException('Current password is incorrect');
    }

    const newHash = await hashPassword(dto.newPassword);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: newHash,
        tokenVersion: { increment: 1 },
      },
    });

    return { message: 'Password updated successfully' };
  }
}
