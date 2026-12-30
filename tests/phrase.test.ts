import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseWalletAddress } from "@/lib/wallet/crypto";
import {
  looksLikePrivateKey,
  looksLikeRecoveryPhrase,
  looksLikeSecretPaste,
} from "@/lib/wallet/phrase";

const PHRASE =
  "abandon ability able about above absent absorb abstract absurd abuse access accident";
const ADDRESS = "11111111111111111111111111111112";

describe("phrase rejection", () => {
  it("detects a recovery phrase and ignores a public address", () => {
    assert.equal(looksLikeRecoveryPhrase(PHRASE), true);
    assert.equal(looksLikeSecretPaste(PHRASE), true);
    assert.equal(looksLikeRecoveryPhrase(ADDRESS), false);
    assert.equal(looksLikeSecretPaste(ADDRESS), false);
  });

  it("detects private-key material", () => {
    assert.equal(looksLikePrivateKey("a".repeat(64)), true);
    assert.equal(looksLikeSecretPaste(`[${Array.from({ length: 64 }, () => 1).join(",")}]`), true);
  });

  it("rejects a recovery phrase in wallet parsing", () => {
    assert.throws(() => parseWalletAddress(PHRASE), /invalid wallet/);
    assert.equal(parseWalletAddress(ADDRESS), ADDRESS);
  });
});
