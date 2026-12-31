// Runs one shard: node shard.mjs <shard-name> <out-dir>
import { SHARDS } from "./shards.mjs";
import { runShard } from "./lib.mjs";

const [name, outDir = "./results"] = process.argv.slice(2);
if (name === "--list") {
  for (const [k, f] of Object.entries(SHARDS)) console.log(k, f().length);
  process.exit(0);
}
if (!SHARDS[name]) {
  console.error(`unknown shard ${name}; choose from ${Object.keys(SHARDS).join(", ")}`);
  process.exit(2);
}
await runShard(name, SHARDS[name](), outDir);
