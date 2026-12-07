import { HttpStatus } from '@nestjs/common';

export class DomainException extends Error {
  constructor(
    public readonly errorCode: string,
    public readonly httpStatus: HttpStatus,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class InsufficientFundsException extends DomainException {
  constructor(message = 'Insufficient wallet balance for this transaction') {
    super('INSUFFICIENT_FUNDS', HttpStatus.UNPROCESSABLE_ENTITY, message);
  }
}

export class DailyLimitExceededException extends DomainException {
  constructor(message = 'Daily outgoing transfer limit exceeded for your wallet tier') {
    super('DAILY_LIMIT_EXCEEDED', HttpStatus.UNPROCESSABLE_ENTITY, message);
  }
}

export class TierMaxBalanceExceededException extends DomainException {
  constructor(message = 'Recipient wallet cannot exceed its tier maximum balance') {
    super('TIER_MAX_BALANCE_EXCEEDED', HttpStatus.UNPROCESSABLE_ENTITY, message);
  }
}

export class WalletRestrictedException extends DomainException {
  constructor(message = 'Wallet status does not permit this operation') {
    super('WALLET_RESTRICTED', HttpStatus.UNPROCESSABLE_ENTITY, message);
  }
}

export class SelfTransferException extends DomainException {
  constructor(message = 'Cannot transfer funds to your own wallet') {
    super('SELF_TRANSFER_NOT_ALLOWED', HttpStatus.UNPROCESSABLE_ENTITY, message);
  }
}

export class IdempotencyConflictException extends DomainException {
  constructor(message = 'A request with this Idempotency-Key is already in progress') {
    super('IDEMPOTENCY_CONFLICT', HttpStatus.CONFLICT, message);
  }
}

export class IdempotencyPayloadMismatchException extends DomainException {
  constructor(message = 'Idempotency-Key cannot be reused with a different request payload') {
    super('IDEMPOTENCY_PAYLOAD_MISMATCH', HttpStatus.UNPROCESSABLE_ENTITY, message);
  }
}

export class ReversalNotAllowedException extends DomainException {
  constructor(message = 'Transaction cannot be reversed') {
    super('REVERSAL_NOT_ALLOWED', HttpStatus.CONFLICT, message);
  }
}

export class ResourceNotFoundException extends DomainException {
  constructor(message = 'Requested resource was not found') {
    super('RESOURCE_NOT_FOUND', HttpStatus.NOT_FOUND, message);
  }
}

export class DuplicateResourceException extends DomainException {
  constructor(message = 'Resource already exists') {
    super('DUPLICATE_RESOURCE', HttpStatus.CONFLICT, message);
  }
}

export class InvalidCredentialsException extends DomainException {
  constructor(message = 'Invalid email or password') {
    super('INVALID_CREDENTIALS', HttpStatus.UNAUTHORIZED, message);
  }
}

export class LedgerInvariantException extends DomainException {
  constructor(message = 'Ledger integrity invariant violated') {
    super('LEDGER_INVARIANT_VIOLATION', HttpStatus.INTERNAL_SERVER_ERROR, message);
  }
}
