import {
  DRYDOCK_CONTRACT_VERSION,
  type EngineMeta,
} from "./contract";
import { LIVE_TOKEN_DISCLAIMER } from "./constants";

export const LIVE_TOKEN_ENGINE: EngineMeta = {
  contractVersion: DRYDOCK_CONTRACT_VERSION,
  quoteKind: "dbc",
  disclaimer: LIVE_TOKEN_DISCLAIMER,
  fakeMoney: true,
  wallet: false,
  transactions: false,
};
