import "server-only";

import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import type { WalletSession } from "@/lib/contract";
import { getSessionSecret } from "@/lib/secrets";
import { SESSION_COOKIE, SESSION_TTL_MS } from "@/lib/wallet/constants";
import { hashSessionToken, randomSessionToken } from "@/lib/wallet/crypto";
import { AuthRequestError } from "@/lib/wallet/origin";
import {
  deleteSession,
  insertSession,
  readSession,
  type SessionRow,
} from "@/lib/wallet/store";

export async function createWalletSession(input: {
  wallet: string;
  nonce: string;
  origin: string;
}): Promise<{ session: WalletSession; token: string }> {
  const secret = await getSessionSecret();
  const token = randomSessionToken();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + SESSION_TTL_MS);
  await insertSession({
    tokenHash: hashSessionToken(secret, token),
    wallet: input.wallet,
    nonce: input.nonce,
    origin: input.origin,
    issuedAt,
    expiresAt,
  });
  return {
    token,
    session: {
      wallet: input.wallet,
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    },
  };
}

export function applySessionCookie(
  response: NextResponse,
  token: string,
  expiresAt: string,
): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function readWalletSession(): Promise<WalletSession | null> {
  const row = await readCurrentSessionRow();
  if (!row) {
    return null;
  }
  return {
    wallet: row.wallet,
    issuedAt: toIso(row.issued_at),
    expiresAt: toIso(row.expires_at),
  };
}

export async function requireWalletSession(): Promise<WalletSession> {
  const session = await readWalletSession();
  if (!session) {
    throw new AuthRequestError(401, "wallet session required");
  }
  return session;
}

export async function destroyWalletSession(): Promise<void> {
  const token = await readSessionCookie();
  if (!token) {
    return;
  }
  const secret = await getSessionSecret();
  await deleteSession(hashSessionToken(secret, token));
}

async function readCurrentSessionRow(): Promise<SessionRow | null> {
  const token = await readSessionCookie();
  if (!token) {
    return null;
  }
  const secret = await getSessionSecret();
  return readSession(hashSessionToken(secret, token));
}

async function readSessionCookie(): Promise<string | null> {
  const jar = await cookies();
  const value = jar.get(SESSION_COOKIE)?.value?.trim() ?? "";
  return value === "" ? null : value;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
