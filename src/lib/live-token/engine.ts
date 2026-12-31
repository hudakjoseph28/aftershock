import { type EngineMeta } from "./contract";
import { LIVE_TOKEN_DISCLAIMER } from "./constants";

export const LIVE_TOKEN_ENGINE: EngineMeta = {
  contractVersion: "1.1.0",
  quoteKind: "live",
  disclaimer: LIVE_TOKEN_DISCLAIMER,
  fakeMoney: true,
  wallet: false,
  transactions: false,
};
