import "server-only";

import { Keypair, PublicKey } from "@solana/web3.js";
import { sql } from "@/lib/db";

export const PRACTICE_RECIPIENT_LABELS = ["Alex", "Sam"] as const;
export type PracticeRecipientLabel = (typeof PRACTICE_RECIPIENT_LABELS)[number];

export type PracticeRecipient = {
  label: PracticeRecipientLabel;
  address: string;
};

type RecipientRow = {
  label: string;
  address: string;
};

export async function ensurePracticeRecipients(wallet: string): Promise<PracticeRecipient[]> {
  const existing = await readPracticeRecipients(wallet);
  const have = new Set(existing.map((row) => row.label));
  for (const label of PRACTICE_RECIPIENT_LABELS) {
    if (have.has(label)) {
      continue;
    }
    const address = generateReceiveOnlyAddress();
    await sql(
      `insert into practice_recipients (owner_wallet, label, address)
       values ($1, $2, $3)
       on conflict (owner_wallet, label) do nothing`,
      [wallet, label, address],
    );
  }
  return readPracticeRecipients(wallet);
}

export async function readPracticeRecipients(wallet: string): Promise<PracticeRecipient[]> {
  const rows = await sql<RecipientRow>(
    `select label, address
     from practice_recipients
     where owner_wallet = $1
     order by label asc`,
    [wallet],
  );
  const byLabel = new Map<PracticeRecipientLabel, string>();
  for (const row of rows) {
    const label = normalizeLabel(row.label);
    if (!label || !isReceiveOnlyAddress(row.address) || byLabel.has(label)) {
      continue;
    }
    byLabel.set(label, new PublicKey(row.address).toBase58());
  }
  return PRACTICE_RECIPIENT_LABELS.flatMap((label) => {
    const address = byLabel.get(label);
    return address ? [{ label, address }] : [];
  });
}

function generateReceiveOnlyAddress(): string {
  const keypair = Keypair.generate();
  const address = keypair.publicKey.toBase58();
  keypair.secretKey.fill(0);
  return address;
}

function normalizeLabel(value: string): PracticeRecipientLabel | null {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "alex") return "Alex";
  if (trimmed === "sam") return "Sam";
  return null;
}

function isReceiveOnlyAddress(value: string): boolean {
  try {
    const key = new PublicKey(value);
    return PublicKey.isOnCurve(key.toBytes()) && !key.equals(PublicKey.default);
  } catch {
    return false;
  }
}
