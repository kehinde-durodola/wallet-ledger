import { BadRequestException, createParamDecorator, ExecutionContext } from '@nestjs/common';

export const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const raw = request.headers['idempotency-key'];
    const key = Array.isArray(raw) ? raw[0] : raw;

    if (!key || key.trim().length === 0) {
      throw new BadRequestException('Idempotency-Key header is required');
    }

    const trimmed = key.trim();
    if (trimmed.length > 128) {
      throw new BadRequestException('Idempotency-Key header must not exceed 128 characters');
    }

    return trimmed;
  },
);
