"use client";
import { useState, useEffect } from "react";
import { Token } from "@/components/Trader";
import { valid } from "@/lib/analysis";
export default function Panel() {
  const [address, set] = useState(""),
    [watch, watchList] = useState<string[]>([]),
    [input, write] = useState("");
  useEffect(() => {
    const ca = new URLSearchParams(location.search).get("token");
    if (ca && valid(ca)) {
      watchList(
        new URLSearchParams(location.search).get("watch")?.split(",") ?? [],
      );
      set(ca);
    }
  }, []);
  return (
    <main id="main" className="mini">
      {address ? (
        <Token
          key={address}
          address={address}
          mini
          initial={watch}
          back={() => {
            watchList([]);
            set("");
          }}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            set(input.trim());
          }}
        >
          <h3>Choose a token</h3>
          <input
            placeholder="Paste Solana mint or pair"
            value={input}
            onChange={(e) => write(e.target.value)}
          />
          <button className="primary wide" disabled={!valid(input.trim())}>
            Load token
          </button>
        </form>
      )}
    </main>
  );
}
