import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Keypair } from "@solana/web3.js";
import { sql } from "@/lib/db";
import { claimGrant } from "@/lib/faucet";
import { bootstrapFoundation } from "@/lib/secrets";

const SIGNATURE =
  "1111111111111111111111111111111111111111111111111111111111111111";

describe("faucet one-grant rule", () => {
  it("returns the existing confirmed grant and does not create a second row", async () => {
    await bootstrapFoundation();
    const wallet = Keypair.generate().publicKey.toBase58();
    await sql(
      `insert into faucet_grants (wallet, amount_lamports, status, signature)
       values ($1, 100000000, 'confirmed', $2)`,
      [wallet, SIGNATURE],
    );

    const request = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: { origin: "http://localhost" },
    });
    const first = await claimGrant(request, wallet);
    const second = await claimGrant(request, wallet);
    const rows = await sql<{ count: string | number }>(
      `select count(*)::int as count from faucet_grants where wallet = $1`,
      [wallet],
    );

    assert.equal(first.httpStatus, 200);
    assert.equal(first.body.status, "confirmed");
    assert.equal(first.body.signature, SIGNATURE);
    assert.equal(second.httpStatus, 200);
    assert.equal(second.body.signature, SIGNATURE);
    assert.equal(Number(rows[0]?.count ?? 0), 1);
  });

  it("keeps one grant row per wallet", async () => {
    await bootstrapFoundation();
    const wallet = Keypair.generate().publicKey.toBase58();
    await sql(
      `insert into faucet_grants (wallet, amount_lamports, status, signature)
       values ($1, 100000000, 'confirmed', $2)`,
      [wallet, SIGNATURE],
    );
    await assert.rejects(() =>
      sql(
        `insert into faucet_grants (wallet, amount_lamports, status, signature)
         values ($1, 100000000, 'confirmed', $2)`,
        [wallet, SIGNATURE],
      ),
    );
  });
});
