import type { HolderGroup, LiveHolder } from "./contract";
import { supplyShareBps } from "./amounts";

function expandExponent(value: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(value);
  if (!m) return value;
  const [, sign, int, frac = "", expText] = m;
  const exp = Number(expText);
  const digits = int + frac;
  const point = int.length + exp;
  let out: string;
  if (point <= 0) out = "0." + "0".repeat(-point) + digits;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = digits.slice(0, point) + "." + digits.slice(point);
  return sign + out;
}

function sumUi(amounts: string[]): string {
  // Holder amounts are already UI decimals. Sum with integer math on a padded scale.
  const scale = 18;
  let total = BigInt(0);
  for (const amount of amounts) {
    const negative = amount.startsWith("-");
    const raw = negative ? amount.slice(1) : amount;
    const [whole, fraction = ""] = expandExponent(String(raw ?? "").trim()).split(".");
    const padded = (fraction + "0".repeat(scale)).slice(0, scale);
    const atoms =
      BigInt(whole || "0") * BigInt(10) ** BigInt(scale) + BigInt(padded || "0");
    total += negative ? -atoms : atoms;
  }
  const base = BigInt(10) ** BigInt(scale);
  const whole = total / base;
  const fraction = (total % base).toString().padStart(scale, "0").replace(/0+$/, "");
  return fraction ? `${whole.toString()}.${fraction}` : whole.toString();
}

export function buildHolderGroups(
  holders: LiveHolder[],
  inventory: LiveHolder[],
  supplyUi: string,
): HolderGroup[] {
  const groups: HolderGroup[] = [];
  const supplyAtoms = uiToScaled(supplyUi);

  for (const row of inventory) {
    groups.push({
      id: `inventory-${row.tokenAccount ?? row.owner}`,
      kind:
        row.label === "Curve vault" ||
        row.exclusionKind === "curve-vault" ||
        row.exclusionKind === "pumpfun-bonding-curve"
          ? "curve-vault"
          : "custom",
      label: row.label ?? "Pool inventory",
      tokenAmount: row.amount,
      supplyShareBps: row.supplyShareBps,
      walletCount: 1,
      wallets: [{ owner: row.owner, tokenAccount: row.tokenAccount, amount: row.amount }],
      isPoolInventory: true,
    });
  }

  const dev = holders.find((row) => row.label === "Dev bag");
  if (dev) {
    groups.push({
      id: "dev-bag",
      kind: "dev-bag",
      label: "Dev bag",
      tokenAmount: dev.amount,
      supplyShareBps: dev.supplyShareBps,
      walletCount: 1,
      wallets: [
        {
          owner: dev.owner,
          tokenAccount: dev.tokenAccount,
          amount: dev.amount,
        },
      ],
      isPoolInventory: false,
    });
  }

  const top = holders.filter((row) => row.label !== "Dev bag").slice(0, 10);
  if (top.length > 0) {
    const tokenAmount = sumUi(top.map((row) => row.amount));
    groups.push({
      id: "top-holders",
      kind: "top-holders",
      label: "Top holders",
      tokenAmount,
      supplyShareBps: supplyShareBps(uiToScaled(tokenAmount), supplyAtoms),
      walletCount: top.length,
      wallets: top.map((row) => ({
        owner: row.owner,
        tokenAccount: row.tokenAccount,
        amount: row.amount,
      })),
      isPoolInventory: false,
    });
  }

  return groups;
}

function uiToScaled(amount: string): bigint {
  const scale = 18;
  const [whole, fraction = ""] = expandExponent(String(amount ?? "").trim()).split(".");
  const padded = (fraction + "0".repeat(scale)).slice(0, scale);
  return (
    BigInt(whole || "0") * BigInt(10) ** BigInt(scale) + BigInt(padded || "0")
  );
}
