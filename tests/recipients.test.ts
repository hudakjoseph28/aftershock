import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { sql } from "@/lib/db";
import { bootstrapFoundation } from "@/lib/secrets";
import { ensurePracticeRecipients } from "@/lib/wallet/recipients";

describe("practice recipients", () => {
  it("stores Alex and Sam public addresses once per wallet and keeps no secrets", async () => {
    await bootstrapFoundation();
    const wallet = Keypair.generate().publicKey.toBase58();
    const first = await ensurePracticeRecipients(wallet);
    const second = await ensurePracticeRecipients(wallet);
    const columns = await sql<{ column_name: string }>(
      `select column_name
       from information_schema.columns
       where table_schema = 'public' and table_name = 'practice_recipients'`,
    );
    const names = columns.map((row) => row.column_name);

    assert.deepEqual(
      first.map((row) => row.label),
      ["Alex", "Sam"],
    );
    assert.deepEqual(second, first);
    for (const recipient of first) {
      const key = new PublicKey(recipient.address);
      assert.equal(PublicKey.isOnCurve(key.toBytes()), true);
      assert.notEqual(recipient.address, wallet);
    }
    assert.equal(names.includes("secret_key"), false);
    assert.equal(names.includes("private_key"), false);
    assert.equal(JSON.stringify(first).includes("secret"), false);
  });
});
