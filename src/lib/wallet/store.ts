import "server-only";

import { sql } from "@/lib/db";
import { AuthRequestError } from "@/lib/wallet/origin";

export type ChallengeRow = {
  nonce: string;
  wallet: string;
  origin: string;
  message: string;
  expires_at: Date | string;
  consumed_at: Date | string | null;
};

export type SessionRow = {
  token_hash: string;
  wallet: string;
  nonce: string;
  origin: string;
  issued_at: Date | string;
  expires_at: Date | string;
};

export async function insertChallenge(row: {
  nonce: string;
  wallet: string;
  origin: string;
  message: string;
  expiresAt: Date;
}): Promise<void> {
  await sql(
    `insert into wallet_challenges (nonce, wallet, origin, message, expires_at)
     values ($1, $2, $3, $4, $5)`,
    [row.nonce, row.wallet, row.origin, row.message, row.expiresAt.toISOString()],
  );
}

export async function consumeChallenge(nonce: string): Promise<ChallengeRow | null> {
  const rows = await sql<ChallengeRow>(
    `update wallet_challenges
     set consumed_at = now()
     where nonce = $1
       and consumed_at is null
       and expires_at > now()
     returning nonce, wallet, origin, message, expires_at, consumed_at`,
    [nonce],
  );
  return rows[0] ?? null;
}

export async function readChallenge(nonce: string): Promise<ChallengeRow | null> {
  const rows = await sql<ChallengeRow>(
    `select nonce, wallet, origin, message, expires_at, consumed_at
     from wallet_challenges
     where nonce = $1`,
    [nonce],
  );
  return rows[0] ?? null;
}

export async function insertSession(row: {
  tokenHash: string;
  wallet: string;
  nonce: string;
  origin: string;
  issuedAt: Date;
  expiresAt: Date;
}): Promise<void> {
  await sql(
    `insert into wallet_sessions (token_hash, wallet, nonce, origin, issued_at, expires_at)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      row.tokenHash,
      row.wallet,
      row.nonce,
      row.origin,
      row.issuedAt.toISOString(),
      row.expiresAt.toISOString(),
    ],
  );
}

export async function readSession(tokenHash: string): Promise<SessionRow | null> {
  const rows = await sql<SessionRow>(
    `select token_hash, wallet, nonce, origin, issued_at, expires_at
     from wallet_sessions
     where token_hash = $1
       and expires_at > now()`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function deleteSession(tokenHash: string): Promise<void> {
  await sql("delete from wallet_sessions where token_hash = $1", [tokenHash]);
}

export async function deleteSessionsForWallet(wallet: string): Promise<void> {
  await sql("delete from wallet_sessions where wallet = $1", [wallet]);
}

export async function hitRateLimit(
  bucket: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  const now = new Date();
  const rows = await sql<{ count: number; window_started_at: Date | string }>(
    `insert into auth_rate_limits (bucket, window_started_at, count)
     values ($1, $2, 1)
     on conflict (bucket) do update
       set count = case
         when auth_rate_limits.window_started_at <= $3 then 1
         else auth_rate_limits.count + 1
       end,
       window_started_at = case
         when auth_rate_limits.window_started_at <= $3 then $2
         else auth_rate_limits.window_started_at
       end
     returning count, window_started_at`,
    [bucket, now.toISOString(), new Date(now.getTime() - windowMs).toISOString()],
  );
  const count = rows[0]?.count ?? 1;
  if (count > limit) {
    throw new AuthRequestError(429, "too many requests");
  }
}

export async function sweepExpiredAuthRows(): Promise<void> {
  await sql("delete from wallet_sessions where expires_at <= now()");
  await sql(
    "delete from wallet_challenges where expires_at <= now() - interval '1 day'",
  );
}
