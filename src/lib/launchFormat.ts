import { compact } from "./chartData";

export function summaryAmount(value: number) {
  const magnitude = Math.abs(value);
  if (magnitude >= 1000) return compact(value);
  if (magnitude > 0 && magnitude < 0.0001) return value.toExponential(1);
  const digits = magnitude >= 1 ? 2 : magnitude >= 0.01 ? 3 : 4;
  return String(Number(value.toFixed(digits)));
}

export function supplyPercent(tokens: number, total: number) {
  const pct = (100 * tokens) / total;
  return pct > 0 && pct < 0.05 ? "<0.1%" : Number(pct.toFixed(1)) + "%";
}

// Preserve sub-cent levels so a positive trigger never appears as zero.
export function capInput(raw: string) {
  if (!raw) return raw;
  if (+raw > 0 && +raw < 0.005) return Number(raw).toExponential(2);
  return String(Number(Number(raw).toFixed(2)));
}

export function rungLabel(cap: number, unit: string, fx: number) {
  const amount = cap * fx;
  const text = amount >= 1000 ? compact(amount) : capInput(String(amount));
  return unit === "USD" ? "$" + text : text + " " + unit;
}
