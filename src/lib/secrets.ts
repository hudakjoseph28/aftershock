import "server-only";

import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { ensureTreasury } from "@/lib/treasury";

const SESSION_SECRET_NAME = "session_secret";

type SecretRow = { value: string };

export async function bootstrapFoundation(): Promise<void> {
  await ensureSessionSecret();
  await ensureTreasury();
}

export async function ensureSessionSecret(): Promise<void> {
  const existing = await readSessionSecret();
  if (existing) {
    return;
  }
  const generated = randomBytes(32).toString("hex");
  await sql(
    `insert into app_secrets (name, value)
     values ($1, $2)
     on conflict (name) do nothing`,
    [SESSION_SECRET_NAME, generated],
  );
  const stored = await readSessionSecret();
  if (!stored) {
    throw new Error("session secret was not stored");
  }
}

export async function getSessionSecret(): Promise<string> {
  await ensureSessionSecret();
  const stored = await readSessionSecret();
  if (!stored) {
    throw new Error("session secret is missing");
  }
  return stored;
}

async function readSessionSecret(): Promise<string | null> {
  const rows = await sql<SecretRow>(
    "select value from app_secrets where name = $1",
    [SESSION_SECRET_NAME],
  );
  const value = rows[0]?.value?.trim() ?? "";
  return value === "" ? null : value;
}
