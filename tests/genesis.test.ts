import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Connection } from "@solana/web3.js";
import { DEVNET_GENESIS_HASH } from "@/lib/contract";
import { assertDevnet } from "@/lib/treasury";

function connectionWithGenesis(genesis: string | Error): Connection {
  return {
    getGenesisHash: async () => {
      if (genesis instanceof Error) {
        throw genesis;
      }
      return genesis;
    },
  } as Connection;
}

describe("devnet genesis fail-closed", () => {
  it("accepts only the Solana devnet genesis hash", async () => {
    const hash = await assertDevnet(connectionWithGenesis(DEVNET_GENESIS_HASH));
    assert.equal(hash, DEVNET_GENESIS_HASH);
  });

  it("refuses a non-devnet genesis hash", async () => {
    await assert.rejects(
      () => assertDevnet(connectionWithGenesis("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d")),
      /not Solana devnet/,
    );
  });

  it("refuses an RPC error instead of continuing", async () => {
    await assert.rejects(
      () => assertDevnet(connectionWithGenesis(new Error("rpc unavailable"))),
      /rpc unavailable/,
    );
  });
});
