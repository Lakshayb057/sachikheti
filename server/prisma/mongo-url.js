import dns from 'dns/promises';

const DEFAULT_MONGO_DB = 'sachikheti';

/**
 * Ensures a MongoDB connection URI includes a database name (required by Prisma)
 * and resolves `mongodb+srv://` SRV/TXT DNS records via Node's native DNS resolver
 * so Prisma's Rust engine works reliably across both Windows and Linux environments.
 */
export async function resolveMongoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  const trimmed = rawUrl.trim();

  if (!trimmed.startsWith('mongodb://') && !trimmed.startsWith('mongodb+srv://')) {
    return trimmed;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  // Prisma requires a database name in the path (e.g. /sachikheti)
  const dbName = parsed.pathname && parsed.pathname !== '/'
    ? parsed.pathname.replace(/^\/+/, '')
    : DEFAULT_MONGO_DB;

  if (!trimmed.startsWith('mongodb+srv://')) {
    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = `/${dbName}`;
    }
    return parsed.toString();
  }

  try {
    const srvHost = `_mongodb._tcp.${parsed.hostname}`;
    const [srvRecords, txtRecords] = await Promise.all([
      dns.resolveSrv(srvHost),
      dns.resolveTxt(parsed.hostname).catch(() => []),
    ]);

    if (!srvRecords || srvRecords.length === 0) {
      parsed.pathname = `/${dbName}`;
      return parsed.toString();
    }

    const hosts = srvRecords
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((r) => `${r.name}:${r.port}`)
      .join(',');

    const params = new URLSearchParams();

    // Apply Atlas TXT record options (e.g. authSource=admin&replicaSet=...)
    for (const chunk of txtRecords) {
      const joined = Array.isArray(chunk) ? chunk.join('') : String(chunk);
      const txtParams = new URLSearchParams(joined);
      for (const [k, v] of txtParams.entries()) {
        params.set(k, v);
      }
    }

    // Explicit query params in DATABASE_URL override TXT defaults
    for (const [k, v] of parsed.searchParams.entries()) {
      params.set(k, v);
    }

    if (!params.has('ssl') && !params.has('tls')) {
      params.set('ssl', 'true');
    }
    if (!params.has('retryWrites')) {
      params.set('retryWrites', 'true');
    }
    if (!params.has('w')) {
      params.set('w', 'majority');
    }

    const auth = parsed.username
      ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@`
      : '';

    return `mongodb://${auth}${hosts}/${dbName}?${params.toString()}`;
  } catch (err) {
    console.warn('[MongoDB URI Resolver] SRV resolution fallback to original URI:', err.message);
    parsed.pathname = `/${dbName}`;
    return parsed.toString();
  }
}
