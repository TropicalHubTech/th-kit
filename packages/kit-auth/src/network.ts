// Which "sender" a request limit counts, and how the visitor's address is read behind proxies.
import { isIP } from "node:net";

/** Parses a valid IPv6 address (zone and embedded IPv4 accepted) into its 128 bits. */
function parseIpv6(address: string): bigint {
  let text = address.split("%")[0] ?? "";
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].reduce(
    (bits, group) => (bits << 16n) | BigInt(Number.parseInt(group, 16)),
    0n,
  );
}

const prefixOf = (bits: bigint, length: number): string =>
  `${((bits >> BigInt(128 - length)) << BigInt(128 - length)).toString(16)}/${length}`;

const toIpv4 = (bits: bigint): string =>
  [24n, 16n, 8n, 0n].map((shift) => String((bits >> shift) & 0xffn)).join(".");

/** The wider block an IPv6 customer is commonly given: the second, coarser thing limits count. */
export const SITE_PREFIX = 48;

export interface NetworkKeys {
  /** The sender: an IPv4 address, or the IPv6 prefix (`/64` by default). */
  network: string;
  /** Everything one customer can pick addresses from: an IPv4 address, or the IPv6 `/48`. */
  site: string;
}

export function networkKeys(ip: string, ipv6Prefix: number): NetworkKeys {
  if (isIP(ip.split("%")[0] ?? "") !== 6) return { network: ip, site: ip };
  const bits = parseIpv6(ip);
  // An IPv4 address written as IPv6 is that IPv4 address: otherwise all of them would share one block.
  if (bits >> 32n === 0xffffn) {
    const address = toIpv4(bits);
    return { network: address, site: address };
  }
  return { network: prefixOf(bits, ipv6Prefix), site: prefixOf(bits, SITE_PREFIX) };
}

/** Removes the port some proxies append (`1.2.3.4:5000`, `[::1]:5000`). */
function withoutPort(entry: string): string {
  const bracketed = /^\[(.+)\](?::\d+)?$/.exec(entry);
  if (bracketed) return bracketed[1] as string;
  return /^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(entry)?.[1] ?? entry;
}

const IPV4_MAPPED_PREFIX = /^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i;

/**
 * The visitor's address. Each proxy in front of the server appends the address it was reached from to `x-forwarded-for`, so with
 * `trustedProxyHops` proxies the visitor is the entry that many places from the right; whatever is further left was chosen by the
 * visitor. A header without that many entries, or whose entry is not an address, did not come through the declared chain: the
 * request then counts as the address of the connection. With 0 hops the header is ignored.
 */
export function clientAddress(input: {
  forwardedFor: string | null;
  peer: string;
  trustedProxyHops: number;
}): string {
  const { forwardedFor, peer, trustedProxyHops } = input;
  const raw =
    trustedProxyHops > 0 ? forwardedFor?.split(",").at(-trustedProxyHops)?.trim() : undefined;
  const entry = raw === undefined ? undefined : withoutPort(raw);
  return (entry && isIP(entry) ? entry : peer).replace(IPV4_MAPPED_PREFIX, "");
}
