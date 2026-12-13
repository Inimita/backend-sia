import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

process.env.NEXT_PUBLIC_SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://mock-test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "mock-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function tryResolveTs(basePath, context, nextResolve) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.mjs`,
  ];
  for (const c of candidates) {
    try {
      return nextResolve(pathToFileURL(c).href, context);
    } catch {
      // try next
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        shortCircuit: true,
        url: pathToFileURL(path.join(__dirname, "stubs", "server-only.mjs")).href,
      };
    }
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    if (specifier === "next/headers") {
      return {
        shortCircuit: true,
        url: pathToFileURL(path.join(__dirname, "stubs", "next-headers.mjs")).href,
      };
    }
    if (specifier.startsWith("@/")) {
      const target = path.join(rootDir, specifier.slice(2));
      const resolved = tryResolveTs(target, context, nextResolve);
      if (resolved) return resolved;
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = path.resolve(parentDir, specifier);
      const resolved = tryResolveTs(target, context, nextResolve);
      if (resolved) return resolved;
    }
    return nextResolve(specifier, context);
  },
});
