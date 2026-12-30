create table if not exists wallet_challenges (
  nonce text primary key,
  wallet text not null,
  origin text not null,
  message text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists wallet_challenges_wallet_created_idx
  on wallet_challenges (wallet, created_at desc);

create table if not exists wallet_sessions (
  token_hash text primary key,
  wallet text not null,
  nonce text not null,
  origin text not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null
);

create index if not exists wallet_sessions_wallet_idx
  on wallet_sessions (wallet);

create table if not exists auth_rate_limits (
  bucket text primary key,
  window_started_at timestamptz not null,
  count integer not null
);
