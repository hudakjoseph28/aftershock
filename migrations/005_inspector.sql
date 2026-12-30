-- Inspector cache and practice-recipient labels.
-- Chain owns coins and chain_transactions in 004_chain.sql.
-- Funding owns faucet_grants in 003_funding.sql.
-- Do not edit 001, 002, 003, or 004.

create table if not exists practice_recipients (
  owner_wallet text not null,
  label text not null,
  address text not null,
  created_at timestamptz not null default now(),
  primary key (owner_wallet, label)
);

create table if not exists inspector_tx_cache (
  signature text primary key,
  raw jsonb not null,
  chain_status text not null,
  cached_at timestamptz not null default now()
);
