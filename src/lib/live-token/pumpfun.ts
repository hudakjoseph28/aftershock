import { PublicKey } from "@solana/web3.js";
import { PUMPFUN_PROGRAM_ID, WRAPPED_SOL_MINT } from "./constants";
import { ensureMainnet, withRpcRetry } from "./rpc";

export interface PumpfunCurve {
  curveAddress: string;
  mint: string;
  virtualTokenReserves: bigint;
  virtualSolReserves: bigint;
  realTokenReserves: bigint;
  realSolReserves: bigint;
  tokenTotalSupply: bigint;
  complete: boolean;
}

export function pumpfunCurvePda(mint: string): string {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("bonding-curve"), new PublicKey(mint).toBuffer()],
    new PublicKey(PUMPFUN_PROGRAM_ID),
  );
  return pda.toBase58();
}

export function decodePumpfunCurve(
  curveAddress: string,
  data: Buffer,
): PumpfunCurve | null {
  if (data.length < 49) {
    return null;
  }
  return {
    curveAddress,
    mint: "",
    virtualTokenReserves: data.readBigUInt64LE(8),
    virtualSolReserves: data.readBigUInt64LE(16),
    realTokenReserves: data.readBigUInt64LE(24),
    realSolReserves: data.readBigUInt64LE(32),
    tokenTotalSupply: data.readBigUInt64LE(40),
    complete: data[48] === 1,
  };
}

export async function readPumpfunCurveAccount(
  address: string,
): Promise<PumpfunCurve | null> {
  const info = await withRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getAccountInfo(new PublicKey(address));
  });
  if (!info || info.owner.toBase58() !== PUMPFUN_PROGRAM_ID) {
    return null;
  }
  return decodePumpfunCurve(address, info.data);
}

export async function readPumpfunCurveForMint(
  mint: string,
): Promise<PumpfunCurve | null> {
  const curveAddress = pumpfunCurvePda(mint);
  const curve = await readPumpfunCurveAccount(curveAddress);
  if (!curve) {
    return null;
  }
  return { ...curve, mint };
}

export function pumpfunPriceSol(curve: PumpfunCurve, baseDecimals: number): string {
  if (curve.virtualTokenReserves <= BigInt(0)) {
    return "0";
  }
  const base = Number(curve.virtualTokenReserves) / 10 ** baseDecimals;
  const quote = Number(curve.virtualSolReserves) / 1e9;
  if (!(base > 0) || !(quote > 0)) {
    return "0";
  }
  return (quote / base).toFixed(18).replace(/\.?0+$/, "");
}

export const PUMPFUN_QUOTE_MINT = WRAPPED_SOL_MINT;
export const PUMPFUN_FEE_BPS = 100;
