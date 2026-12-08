# Wallet Ledger

![NestJS](https://img.shields.io/badge/NestJS-11-E0234E?style=flat-square&logo=nestjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?style=flat-square&logo=prisma&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=flat-square&logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?style=flat-square&logo=docker&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)

A backend-only **Closed-Loop Digital Wallet & Internal Payment System** built on an immutable **Double-Entry Accounting Ledger** using **NestJS**, **TypeScript**, **PostgreSQL**, **Prisma**, **Redis**, and **BullMQ**.

Designed to run locally or via Docker with **zero external third-party dependencies**—anyone can clone the repository, open Swagger UI at `/docs`, register customers, execute concurrent P2P transfers, test idempotency, enforce tier limits, run forced reversals, and verify global ledger integrity.

---

## Key Engineering Highlights

- **4-Table Double-Entry Ledger Core:** Cleanly separates product state (`wallets`) from accounting buckets (`ledger_accounts`), business events (`transactions`), and immutable journal legs (`ledger_entries` with `balance_before` & `balance_after` snapshots on every debit and credit).
- **Zero-Float Integer Accounting (`BIGINT` Kobo):** All monetary amounts and balances are stored in minor units (`1 NGN = 100 Kobo`), eliminating IEEE-754 rounding drift and aligning natively with Nigerian payment processors.
- **Deadlock-Free Concurrency Control:** Balance mutations acquire PostgreSQL row-level locks (`SELECT ... FOR UPDATE`) in deterministic ascending `ledger_accounts.id` order inside 10s-timeout ACID transactions (`SET LOCAL lock_timeout = '5000ms'`), preventing double-spends and bidirectional `A <-> B` deadlocks without OCC retry loops on hot system accounts.
- **Stripe-Style Idempotency (`POST /transfers`):** Enforces `(user_id, request_path, key)` uniqueness with canonical SHA-256 `request_hash` validation, cached `201`/`422` response replay, `409` active-request protection, and atomic `60s` stale-lock reclamation if a worker crashes mid-flight.
- **Transactional Outbox + BullMQ (`FOR UPDATE SKIP LOCKED`):** Emits `USER_REGISTERED`, `TRANSFER_POSTED`, and `TRANSACTION_REVERSED` events inside the same DB transaction as the financial write, polled via `SKIP LOCKED` and processed asynchronously with exponential backoff and dead-lettering (`FAILED` after 5 attempts).
- **Isolated Customer vs. Back-Office Auth:** Separate `users` and `admins` tables, separate `JWT_USER_SECRET` and `JWT_ADMIN_SECRET` signing keys, `CanActivate` guards (`UserAuthGuard`, `AdminAuthGuard`), timing-attack-resistant `bcrypt` login, and `token_version` JWT revocation on password change.
- **Tiered Limits & Auditable Forced Reversals:** Dynamic `Africa/Lagos` (WAT) daily transfer limits, recipient tier max-balance caps, configurable transfer fees, and Admin reversals supporting `force: false` (safe) or `force: true` (overdraft recovery automatically settled by future inflows), backed by an append-only `admin_audit_logs` trail and global `integrity-check` reconciliation.

---

## Double-Entry Accounting Model

Every posted transaction satisfies `SUM(DEBIT) === SUM(CREDIT)` globally and per transaction.

### Chart of Accounts

| Account | Type | Normal Balance | Purpose |
| :--- | :--- | :--- | :--- |
| **User Wallets** *(1 per user)* | `LIABILITY` | `CREDIT` | Customer funds owed by the platform (`balance = credits - debits`). |
| `SYS_SIGNUP_BONUS_EXPENSE` | `EXPENSE` | `DEBIT` | Tracks promotional welcome bonuses issued (capped by `MAX_SIGNUP_BONUS_BUDGET_KOBO`). |
| `SYS_TRANSFER_FEE_REVENUE` | `REVENUE` | `CREDIT` | Platform revenue collected from transfer fees. |
| `SYS_PAYSTACK_CLEARING` | `ASSET` | `DEBIT` | Pre-seeded clearing account for Stage 2 external Paystack funding. |

### Example: ₦400 P2P Transfer with ₦10 Fee

| Ledger Account | Direction | Amount | Effect on Balance |
| :--- | :--- | ---: | :--- |
| Sender Wallet (`LIABILITY`) | `DEBIT` | `41,000` Kobo | `-₦410.00` |
| Recipient Wallet (`LIABILITY`) | `CREDIT` | `40,000` Kobo | `+₦400.00` |
| `SYS_TRANSFER_FEE_REVENUE` (`REVENUE`) | `CREDIT` | `1,000` Kobo | `+₦10.00` |

> **Reversals:** Reversing an `INTERNAL_TRANSFER` marks the original transaction `REVERSED` and posts a compensating `REVERSAL` (`POSTED`) flipping all legs (`parent_transaction_id` is `UNIQUE` at the DB level so a transfer can never be reversed twice).

---

## Architecture

The codebase is structured as a **NestJS Modular Monolith**, separating the internal financial/reliability kernel (`src/core/`) from thin HTTP feature modules (`src/modules/`).

```mermaid
flowchart TD
    subgraph Core["src/core/ (No HTTP Controllers)"]
        Prisma["PrismaModule (PostgreSQL)"]
        Ledger["LedgerModule (FOR UPDATE Gatekeeper + Integrity Check)"]
        Idemp["IdempotencyModule (SHA-256 + 60s Reclaim)"]
        Outbox["OutboxModule (SKIP LOCKED Poller + BullMQ Worker)"]
    end

    subgraph Modules["src/modules/ (HTTP Controllers + DTOs)"]
        Auth["AuthModule (/auth/*)"]
        Users["UsersModule (/users/*)"]
        Wallets["WalletsModule (/wallets/*)"]
        Transfers["TransfersModule (/transfers)"]
        Admin["AdminModule (/admin/*)"]
    end

    Auth --> Ledger
    Auth --> Outbox
    Transfers --> Ledger
    Transfers --> Idemp
    Transfers --> Outbox
    Admin --> Ledger
    Admin --> Outbox
    Wallets --> Prisma
    Users --> Prisma
```

<details>
<summary><strong>Project Directory Layout</strong></summary>

```text
wallet-ledger/
├── prisma/
│   ├── schema.prisma                 # 10 PostgreSQL models, enums, relations & indexes
│   ├── seed.ts                       # Idempotent seed for default Admin & SYS_* accounts
│   └── migrations/                   # SQL migrations + CHECK constraints & partial outbox index
├── src/
│   ├── config/                       # Zod env validation, typed app config & wallet tier limits
│   ├── common/                       # Decorators, domain exceptions, global filter, logger, utils
│   ├── core/
│   │   ├── prisma/                   # Global PrismaService with graceful shutdown
│   │   ├── ledger/                   # LedgerService & LedgerReconciliationService
│   │   ├── idempotency/              # IdempotencyService
│   │   └── outbox/                   # OutboxService, OutboxPoller & BullMQ NotificationProcessor
│   └── modules/
│       ├── auth/                     # Customer registration (+ ₦1,000 bonus), login & UserAuthGuard
│       ├── users/                    # Profile & password change (revokes stale JWTs)
│       ├── wallets/                  # Balance/limits, beneficiary lookup, statements & receipts
│       ├── transfers/                # P2P transfers with idempotency & atomic ledger posting
│       └── admin/                    # Isolated admin auth, status/tier controls, reversals & audit
└── test/
    ├── unit/                         # Fast Jest unit tests (LedgerService, IdempotencyService)
    └── e2e/                          # Supertest suites against real PostgreSQL & Redis
```

</details>

---

## Quickstart

### Option A: One-Command Full Docker Stack (Recommended for Quick Evaluation)

Requires only **Docker Desktop**. Starts PostgreSQL 16, Redis 7, applies migrations, seeds the default Admin & system accounts, and boots the API:

```bash
docker compose --profile full up --build
```

Once `[Bootstrap] Swagger docs available at http://localhost:3000/docs` appears, open **`http://localhost:3000/docs`** in your browser.

---

### Option B: Local Development (Infra in Docker, NestJS on Node)

**Prerequisites:** Node.js `>= 22`, npm, and Docker Desktop.

1. **Clone & install dependencies:**
   ```bash
   git clone https://github.com/kehinde-durodola/wallet-ledger.git
   cd wallet-ledger
   npm install
   ```

2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```

3. **Start PostgreSQL & Redis:**
   ```bash
   docker compose up -d
   ```

4. **Apply migrations, seed, and start the server:**
   ```bash
   npx prisma migrate dev
   npm run prisma:seed
   npm run start:dev
   ```

5. **Open Swagger UI:** **`http://localhost:3000/docs`**

---

## Exploring the API in Swagger (`/docs`)

Default seeded Admin credentials (from `.env.example`):
- **Email:** `admin@walletledger.local`
- **Password:** `AdminPassword123!`

Suggested walkthrough in Swagger:
1. Register two customers via `POST /auth/register` — each receives a 10-digit `30XXXXXXXX` account number and **₦1,000.00** (`100000` Kobo) signup bonus (logged asynchronously by `NotificationProcessor`).
2. Copy User 1's `accessToken` into **Authorize -> `user-jwt`**.
3. Preview User 2's name with `GET /wallets/lookup?accountNumber=...`.
4. Send funds via `POST /transfers` with an `Idempotency-Key` header, then click **Execute** again with the same key to verify safe replay without double-debiting.
5. Inspect `GET /wallets/me/transactions` to see `balanceBefore`, `balanceAfter`, and fee breakdown.
6. Log in via `POST /admin/auth/login`, authorize **`admin-jwt`**, test `PATCH /admin/wallets/:id/tier`, `POST /admin/transactions/:id/reverse`, `GET /admin/audit-logs`, and `GET /admin/ledger/integrity-check` (`healthy: true`).

### API Endpoints Summary

| Group | Endpoints |
| :--- | :--- |
| **Auth & Users** | `POST /auth/register`, `POST /auth/login`, `GET /users/me`, `PATCH /users/me/password` |
| **Wallets** | `GET /wallets/me`, `GET /wallets/lookup`, `GET /wallets/me/transactions`, `GET /wallets/me/transactions/:reference` |
| **Transfers** | `POST /transfers` *(requires `Idempotency-Key` header)* |
| **Admin** | `POST /admin/auth/login`, `GET /admin/users`, `PATCH /admin/users/:id/status`, `PATCH /admin/wallets/:id/status`, `PATCH /admin/wallets/:id/tier`, `GET /admin/ledger/accounts`, `GET /admin/ledger/integrity-check`, `GET /admin/transactions`, `GET /admin/transactions/:id`, `POST /admin/transactions/:id/reverse`, `GET /admin/audit-logs` |

---

## Running Automated Tests

### 1. Unit Tests (Mocked DB — 2 suites, 13 tests)
Covers `LedgerService` double-entry/overdraft invariants and `IdempotencyService` canonical hashing & 60s stale reclaim:

```bash
npm test
```

### 2. E2E Integration & Concurrency Tests (Real PostgreSQL & Redis — 4 suites, 12 tests)
Tests run sequentially (`--runInBand`) against a dedicated `wallet_ledger_test` database so your development database remains untouched:

1. Create and migrate `wallet_ledger_test` (one-time setup):
   ```bash
   docker exec wallet_ledger_postgres psql -U postgres -c "CREATE DATABASE wallet_ledger_test;"
   DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wallet_ledger_test?schema=public" npx prisma migrate deploy
   DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wallet_ledger_test?schema=public" npm run prisma:seed
   ```
2. Run E2E tests:
   ```bash
   npm run test:e2e
   ```

**What the E2E suite proves:**
- ₦1,000 signup bonus + promo budget cap exhaustion + JWT revocation on password change
- **5x parallel double-spend race (`Promise.all`)** — exactly 1 succeeds (`201`), 4 fail cleanly (`422`)
- **Simultaneous bidirectional `A -> B` & `B -> A` transfers (`Promise.all`)** — both succeed with zero deadlocks
- Idempotency `201`/`422` replay and `422` payload-mismatch rejection
- `PND` / `SUSPENDED` enforcement, `force: false` vs. `force: true` overdraft reversals + automatic debt recovery, `audit-logs`, and `GET /admin/ledger/integrity-check` (`healthy: true`)

---

## Roadmap (Stage 2 — External Funding)

The database schema (`external_fundings`) and Chart of Accounts (`SYS_PAYSTACK_CLEARING`) are already provisioned for Stage 2:
- Paystack payment initialization (`POST /fundings/initialize`)
- HMAC-SHA512 webhook signature verification & idempotent settlement (`POST /webhooks/paystack`)
- Scheduled BullMQ reconciliation polling Paystack's Verify API for stale `INITIALIZED` payments

---

## Author

**Kehinde Durodola**
- GitHub: [@kehinde-durodola](https://github.com/kehinde-durodola)
- LinkedIn: [linkedin.com/in/kehinde-durodola](https://www.linkedin.com/in/kehinde-durodola)

## License

MIT
