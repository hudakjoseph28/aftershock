import { PublicKey } from "@solana/web3.js";
import type { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { METADATA_PROGRAM_ID } from "./constants";
import { METADATA_CACHE_MS } from "./constants";
import { readFreshCache, writeCache } from "./cache";
import type { SectionFreshness } from "./types";
import { ensureMainnet } from "./rpc";

export interface TokenMetadata {
  name?: string;
  symbol?: string;
  uri?: string;
  imageUrl?: string;
}

function decodeMetaplex(data: Buffer): TokenMetadata {
  // key(1) + updateAuthority(32) + mint(32) then borsh strings: name, symbol, uri
  let offset = 1 + 32 + 32;
  const readString = (): string => {
    const len = data.readUInt32LE(offset);
    offset += 4;
    const raw = data.subarray(offset, offset + len);
    offset += len;
    return raw.toString("utf8").replace(/\0/g, "").trim();
  };
  const name = readString();
  const symbol = readString();
  const uri = readString();
  return {
    name: name || undefined,
    symbol: symbol || undefined,
    uri: uri || undefined,
  };
}

async function imageFromUri(uri?: string): Promise<string | undefined> {
  if (!uri || !/^https?:\/\//i.test(uri)) return undefined;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    const response = await fetch(uri, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    clearTimeout(timer);
    if (!response.ok) return undefined;
    const body = (await response.json()) as { image?: string };
    const image = body.image?.trim();
    return image && /^https?:\/\//i.test(image) ? image : undefined;
  } catch {
    return undefined;
  }
}

export async function loadTokenMetadata(
  client: DynamicBondingCurveClient | null,
  mint: string,
  dbcPoolAddress?: string,
): Promise<{ metadata: TokenMetadata; freshness: SectionFreshness }> {
  const cacheKey = `meta:${mint}`;
  const cached = readFreshCache<TokenMetadata>(cacheKey, METADATA_CACHE_MS);
  if (cached) {
    return {
      metadata: cached.value,
      freshness: {
        status: "ok",
        fetchedAtUnix: cached.fetchedAtUnix,
        source: cached.source,
      },
    };
  }

  try {
    let dbcName: string | undefined;
    if (dbcPoolAddress && client) {
      const poolMeta = await client.state.getPoolMetadata(dbcPoolAddress);
      dbcName = poolMeta?.name?.trim() || undefined;
    }

    const connection = await ensureMainnet();
    const [pda] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("metadata"),
        new PublicKey(METADATA_PROGRAM_ID).toBuffer(),
        new PublicKey(mint).toBuffer(),
      ],
      new PublicKey(METADATA_PROGRAM_ID),
    );
    const account = await connection.getAccountInfo(pda);
    if (!account) {
      if (dbcName) {
        const metadata = { name: dbcName };
        const stored = writeCache(cacheKey, metadata, "dbc-metadata");
        return {
          metadata,
          freshness: {
            status: "ok",
            fetchedAtUnix: stored.fetchedAtUnix,
            source: stored.source,
          },
        };
      }
      return {
        metadata: {},
        freshness: {
          status: "unknown",
          fetchedAtUnix: null,
          reason: "No on-chain metadata account for this mint.",
        },
      };
    }
    const chainMeta = decodeMetaplex(account.data);
    const metadata = {
      name: dbcName ?? chainMeta.name,
      symbol: chainMeta.symbol,
      uri: chainMeta.uri,
      imageUrl: await imageFromUri(chainMeta.uri),
    };
    if (!metadata.name && !metadata.symbol) {
      return {
        metadata: {},
        freshness: {
          status: "unknown",
          fetchedAtUnix: null,
          reason: "On-chain metadata did not include a name or symbol.",
        },
      };
    }
    const stored = writeCache(cacheKey, metadata, "metaplex");
    return {
      metadata,
      freshness: {
        status: "ok",
        fetchedAtUnix: stored.fetchedAtUnix,
        source: stored.source,
      },
    };
  } catch (error) {
    const stale = readFreshCache<TokenMetadata>(cacheKey, Number.POSITIVE_INFINITY);
    if (stale) {
      return {
        metadata: stale.value,
        freshness: {
          status: "stale",
          fetchedAtUnix: stale.fetchedAtUnix,
          source: stale.source,
          reason: error instanceof Error ? error.message : "Metadata refresh failed.",
        },
      };
    }
    return {
      metadata: {},
      freshness: {
        status: "unknown",
        fetchedAtUnix: null,
        reason: error instanceof Error ? error.message : "Metadata read failed.",
      },
    };
  }
}
