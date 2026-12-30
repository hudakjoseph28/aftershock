# Drydock

Independent practice launchpad for Solana **devnet**. Students connect Phantom, launch a token on a bonding curve, and inspect every transaction. This repository is the app foundation: Next.js 15, pinned chain SDKs, Postgres/PGlite storage, and a server-generated devnet treasury.

Drydock is an independent project. It is not affiliated with Meteora.

## Requirements

- Node.js >= 22.12.0
- npm

## Setup

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Local development stores data in `.pglite/` when `DATABASE_URL` is unset. Do not commit that folder.

If this machine already has `DATABASE_URL` for some other database, unset it for local runs:

```bash
env -u DATABASE_URL npm run dev
```

## Build

```bash
npm run build
```

The build runs `next build` and then `scripts/migrate.mjs`. Migrations apply only when `DATABASE_URL` is set.

## Foundation endpoints

- `GET /api/health` — devnet readiness, treasury public address, and treasury balance
- `GET /api/treasury` — treasury public address and balance

The treasury keypair and session secret are generated on server start and stored only in the database. These endpoints never return secrets.

The server refuses to read balances unless the RPC genesis hash is Solana devnet (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`).

## Shared types

Other app areas import wallet session, coin, preset, prepared transaction, quote, history, and treasury types from `src/lib/contract.ts`.

## Chain packages

- `@meteora-ag/dynamic-bonding-curve-sdk` pinned to `2.0.1`
- `@solana/web3.js` pinned to `1.99.0`
