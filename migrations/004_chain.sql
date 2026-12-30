create table if not exists coins (
  id text primary key,
  mint text not null unique,
  pool text not null,
  config text not null,
  creator text not null,
  name text not null,
  symbol text not null,
  description text not null default '',
  artwork_preset text not null,
  preset_id text not null,
  launch_signature text,
  status text not null,
  metadata_frozen boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists prepared_transactions (
  id text primary key,
  kind text not null,
  wallet text not null,
  fee_payer text not null,
  coin_id text,
  mint text,
  message_base64 text not null,
  message_hash text not null,
  transaction_base64 text not null,
  blockhash text not null,
  last_valid_block_height bigint not null,
  preview jsonb not null,
  expected jsonb not null default '{}'::jsonb,
  status text not null default 'prepared',
  signature text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists chain_transactions (
  id text primary key,
  wallet text not null,
  kind text not null,
  coin_id text,
  mint text,
  signature text not null unique,
  status text not null,
  message_hash text not null,
  blockhash text not null,
  last_valid_block_height bigint not null,
  expected jsonb not null default '{}'::jsonb,
  parsed jsonb,
  created_at timestamptz not null default now()
);

create index if not exists coins_creator_idx on coins (creator);
create index if not exists prepared_transactions_wallet_idx on prepared_transactions (wallet);
create index if not exists chain_transactions_wallet_idx on chain_transactions (wallet);
create index if not exists chain_transactions_mint_idx on chain_transactions (mint);
