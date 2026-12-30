-- Funding: faucet grants and shared DBC configs.
-- Wallet sessions live in 002_wallet_auth.sql. Do not edit 001 or 002.

create table if not exists faucet_grants (
  wallet text primary key,
  amount_lamports bigint not null,
  status text not null,
  signature text,
  blockhash text,
  last_valid_block_height bigint,
  signed_tx text,
  ip_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz,
  constraint faucet_grants_amount check (amount_lamports = 100000000),
  constraint faucet_grants_status check (status in ('reserved', 'submitted', 'confirmed', 'failed'))
);

create index if not exists faucet_grants_status_idx on faucet_grants (status);
create index if not exists faucet_grants_created_idx on faucet_grants (created_at);

create table if not exists faucet_daily_usage (
  day date primary key,
  granted integer not null default 0,
  constraint faucet_daily_usage_granted check (granted >= 0)
);

create table if not exists faucet_ip_usage (
  ip_hash text not null,
  hour_start timestamptz not null,
  granted integer not null default 0,
  primary key (ip_hash, hour_start),
  constraint faucet_ip_usage_granted check (granted >= 0)
);

create table if not exists dbc_configs (
  preset_id text primary key,
  address text,
  status text not null,
  signature text,
  blockhash text,
  last_valid_block_height bigint,
  signed_tx text,
  config_secret text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz,
  constraint dbc_configs_preset check (preset_id in ('simple', 'anti-sniper', 'steep', 'layered')),
  constraint dbc_configs_status check (status in ('pending', 'submitted', 'confirmed', 'failed'))
);

create table if not exists funding_locks (
  name text primary key,
  holder text not null,
  expires_at timestamptz not null
);
