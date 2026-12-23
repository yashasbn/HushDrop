const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function verifiedTlsUrl(url: string) {
  if (!/^postgres(?:ql)?:\/\//i.test(url) || /[#\r\n\t]/.test(url)) {
    throw new Error("Invalid DATABASE_URL: use a PostgreSQL URL without a fragment");
  }

  const queryStart = url.indexOf("?");
  const base = queryStart === -1 ? url : url.slice(0, queryStart);
  const params = new URLSearchParams(queryStart === -1 ? "" : url.slice(queryStart));

  // postgres.js accepts multiple hosts, a query override and a PGHOST fallback.
  // Only exempt a single explicit loopback host, preserving the raw credentials.
  const authority = base.slice(base.indexOf("://") + 3).split("/", 1)[0];
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  if (loopbackHosts.has(host) && !params.has("host")) return url;

  params.set("sslmode", "verify-full");
  return `${base}?${params}`;
}
