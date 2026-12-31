import { existsSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const srcRoot = resolvePath(dirname(fileURLToPath(import.meta.url)), "../src");

function existingTs(base) {
  const candidates = [`${base}.ts`, `${base}.tsx`, resolvePath(base, "index.ts")];
  const mapped = candidates.find((candidate) => existsSync(candidate));
  if (mapped) return mapped;
  if (
    existsSync(base) &&
    (base.endsWith(".ts") ||
      base.endsWith(".tsx") ||
      base.endsWith(".js") ||
      base.endsWith(".mjs") ||
      base.endsWith(".json"))
  ) {
    return base;
  }
  return undefined;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const mapped = existingTs(resolvePath(srcRoot, specifier.slice(2)));
    if (mapped) {
      return { shortCircuit: true, url: pathToFileURL(mapped).href };
    }
  }
  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL &&
    !specifier.endsWith(".ts") &&
    !specifier.endsWith(".tsx") &&
    !specifier.endsWith(".js") &&
    !specifier.endsWith(".mjs") &&
    !specifier.endsWith(".json")
  ) {
    const parent = fileURLToPath(context.parentURL);
    const mapped = existingTs(resolvePath(dirname(parent), specifier));
    if (mapped) {
      return { shortCircuit: true, url: pathToFileURL(mapped).href };
    }
  }
  return nextResolve(specifier, context);
}
