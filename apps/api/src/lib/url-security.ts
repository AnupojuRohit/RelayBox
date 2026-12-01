import dns from 'node:dns/promises';
import net from 'node:net';
import { UnsafeDestinationError } from './errors.js';

export interface UrlSecurityOptions {
  allowPrivateNetworks?: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return -1;
  }
  const [a, b, c, d] = parts as [number, number, number, number];
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

function inCidr4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt < 0 || ipInt < 0) return false;
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isPrivateOrReservedIpv4(ip: string): boolean {
  const ipInt = ipv4ToInt(ip);
  if (ipInt < 0) return true;

  return (
    inCidr4(ipInt, '0.0.0.0', 8) || // "This" network
    inCidr4(ipInt, '10.0.0.0', 8) || // RFC 1918 private
    inCidr4(ipInt, '100.64.0.0', 10) || // CGNAT
    inCidr4(ipInt, '127.0.0.0', 8) || // Loopback
    inCidr4(ipInt, '169.254.0.0', 16) || // Link-local & cloud metadata (169.254.169.254)
    inCidr4(ipInt, '172.16.0.0', 12) || // RFC 1918 private
    inCidr4(ipInt, '192.0.0.0', 24) || // IETF protocol assignments
    inCidr4(ipInt, '192.0.2.0', 24) || // TEST-NET-1
    inCidr4(ipInt, '192.168.0.0', 16) || // RFC 1918 private
    inCidr4(ipInt, '198.18.0.0', 15) || // Benchmarking
    inCidr4(ipInt, '198.51.100.0', 24) || // TEST-NET-2
    inCidr4(ipInt, '203.0.113.0', 24) || // TEST-NET-3
    inCidr4(ipInt, '224.0.0.0', 4) || // Multicast
    inCidr4(ipInt, '240.0.0.0', 4) // Reserved / Broadcast
  );
}

export function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split('%')[0] ?? '';
  if (normalized === '::' || normalized === '::1') {
    return true;
  }

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIpv4(mapped);
    }
  }

  // Unique local addresses (fc00::/7 -> fc.. or fd..)
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }

  // Link-local unicast (fe80::/10 -> fe80..febf)
  if (/^fe[89ab][0-9a-f]:/i.test(normalized)) {
    return true;
  }

  // Multicast (ff00::/8)
  if (normalized.startsWith('ff')) {
    return true;
  }

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateOrReservedIpv4(ip);
  if (version === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

export function validateDestinationUrlSyntax(
  rawUrl: string,
  options: UrlSecurityOptions = {},
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UnsafeDestinationError('Destination URL must be a valid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeDestinationError(
      `Unsupported URL scheme '${parsed.protocol}'. Only http: and https: are allowed`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeDestinationError('Destination URL must not contain embedded credentials');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw new UnsafeDestinationError('Destination URL must include a hostname');
  }

  if (!options.allowPrivateNetworks) {
    if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
      throw new UnsafeDestinationError('Destination URL cannot target localhost or internal hostnames');
    }

    const bareHost = hostname.startsWith('[') && hostname.endsWith(']')
      ? hostname.slice(1, -1)
      : hostname;

    if (net.isIP(bareHost) !== 0 && isPrivateOrReservedIp(bareHost)) {
      throw new UnsafeDestinationError('Destination URL cannot target private, loopback, or reserved IP addresses');
    }
  }

  return parsed;
}

export interface ResolvedDestination {
  url: URL;
  resolvedAddress: string;
  family: 4 | 6;
}

/**
 * Validates syntax and resolves DNS, ensuring all resolved IP addresses are public
 * (unless allowPrivateNetworks is explicitly enabled for local integration tests).
 * Returning the validated resolved IP allows the HTTP client to pin the connection
 * to that exact IP, mitigating DNS rebinding TOCTOU races.
 */
export async function resolveAndValidateDestinationUrl(
  rawUrl: string,
  options: UrlSecurityOptions = {},
): Promise<ResolvedDestination> {
  const parsed = validateDestinationUrlSyntax(rawUrl, options);
  const hostname = parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
    ? parsed.hostname.slice(1, -1)
    : parsed.hostname;

  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4 || ipVersion === 6) {
    if (!options.allowPrivateNetworks && isPrivateOrReservedIp(hostname)) {
      throw new UnsafeDestinationError('Destination IP address is private, loopback, or reserved');
    }
    return { url: parsed, resolvedAddress: hostname, family: ipVersion };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'DNS lookup failed';
    throw new UnsafeDestinationError(`DNS resolution failed for '${hostname}': ${message}`);
  }

  if (records.length === 0) {
    throw new UnsafeDestinationError(`DNS resolution returned no addresses for '${hostname}'`);
  }

  for (const record of records) {
    if (!options.allowPrivateNetworks && isPrivateOrReservedIp(record.address)) {
      throw new UnsafeDestinationError(
        `Destination hostname '${hostname}' resolved to a blocked private or reserved IP address`,
      );
    }
  }

  const first = records[0]!;
  return {
    url: parsed,
    resolvedAddress: first.address,
    family: first.family === 6 ? 6 : 4,
  };
}
