import type { Options } from "postgres";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function splitUrl(url: string) {
  const rest = url.slice(url.indexOf("://") + 3);
  const end = rest.search(/[/?]/);
  return { authority: end === -1 ? rest : rest.slice(0, end), tail: end === -1 ? "" : rest.slice(end) };
}

// Mirrors postgres.js host resolution: a `host` query parameter overrides the
// authority, commas list several hosts, and an empty host falls back to PGHOST.
// Anything that is not provably loopback is treated as remote.
export function isLoopbackDatabaseUrl(url: string) {
  const { authority, tail } = splitUrl(url);
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  try {
    return loopbackHosts.has(host) && !new URL(`postgres://x${tail}`).searchParams.has("host");
  } catch {
    return false;
  }
}

export function databaseOptions(url: string): Options {
  return {
    max: 1,
    connect_timeout: 5,
    idle_timeout: 10,
    ...(isLoopbackDatabaseUrl(url) ? {} : { ssl: "verify-full" as const }),
  };
}

export function verifiedTlsUrl(url: string) {
  if (isLoopbackDatabaseUrl(url)) return url;
  const queryStart = url.indexOf("?", url.indexOf("://") + 3);
  const params = new URLSearchParams(queryStart === -1 ? "" : url.slice(queryStart + 1));
  params.set("sslmode", "verify-full");
  return `${queryStart === -1 ? url : url.slice(0, queryStart)}?${params}`;
}
