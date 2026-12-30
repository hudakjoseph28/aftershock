create table if not exists app_secrets (
  name text primary key,
  value text not null,
  created_at timestamptz not null default now()
);

create table if not exists treasury_keys (
  id smallint primary key default 1,
  public_key text not null,
  secret_key text not null,
  created_at timestamptz not null default now(),
  constraint treasury_keys_singleton check (id = 1)
);
