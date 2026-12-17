// Of het platform een adres mag openen (SSRF-wacht).
//
// De adressen voor de website-analyse en de landingsaudit komen uit advertentiedata die het bureau zelf zet
// (eindadressen) of die het bureau opgeeft (concurrenten). Zonder deze wacht kon een eindadres als
// http://169.254.169.254/ of http://localhost:3000/ het platform een verzoek naar zijn eigen netwerk laten
// doen. Regels: alleen http en https, alleen poort 80 en 443, geen gebruikersnaam of wachtwoord in het adres,
// en na een DNS-lookup geen privé-, loopback-, link-local-, metadata-, CGNAT- of IPv6 ULA-adres (ook niet als
// IPv4 in IPv6 verpakt).
//
// Grens: dit toetst de naam op het moment van de lookup. Chromium lost de naam daarna zelf op; een domein dat
// tussendoor van adres wisselt (DNS-rebinding) is zo niet helemaal uit te sluiten. Daarom toetst de renderer
// elk verzoek opnieuw, en draait de browser zonder toegang tot iets anders dan wat Vercel een functie geeft.

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export type AdresOordeel = { ok: true } | { ok: false; reden: string };

export type Lookup = (host: string) => Promise<Array<{ address: string; family: number }>>;

export const standaardLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

/** De vorm van het adres, zonder DNS: protocol, poort, inloggegevens, een letterlijk IP of localhost. */
export function adresVorm(url: string): { ok: true; host: string } | { ok: false; reden: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reden: "geen geldig adres" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reden: `protocol ${u.protocol} niet toegestaan` };
  if (u.username || u.password) return { ok: false, reden: "inloggegevens in het adres" };
  const poort = u.port === "" ? (u.protocol === "https:" ? 443 : 80) : Number(u.port);
  if (poort !== 80 && poort !== 443) return { ok: false, reden: `poort ${poort} niet toegestaan` };
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return { ok: false, reden: "geen host" };
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, reden: `interne naam ${host}` };
  }
  if (isIP(host) && isPriveIp(host)) return { ok: false, reden: `intern adres ${host}` };
  return { ok: true, host };
}

function ipv4Getallen(ip: string): number[] | null {
  const delen = ip.split(".");
  if (delen.length !== 4) return null;
  const n = delen.map((d) => (/^\d{1,3}$/.test(d) ? Number(d) : NaN));
  return n.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) ? n : null;
}

function ipv4Prive(ip: string): boolean {
  const n = ipv4Getallen(ip);
  if (!n) return true; // onleesbaar: niet openen
  const [a, b] = n;
  return (
    a === 0 || // "dit netwerk"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local, ook het metadata-adres 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && n[2] === 0) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmark
    a >= 224 // multicast en gereserveerd, ook 255.255.255.255
  );
}

/** Een IPv6-adres als acht getallen van 16 bits (ook met `::` en een IPv4-staart); null als het niet te lezen is. */
export function ipv6Groepen(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const v4 = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4Getallen(v4[2]);
    if (!n) return null;
    s = `${v4[1]}${((n[0] << 8) | n[1]).toString(16)}:${((n[2] << 8) | n[3]).toString(16)}`;
  }
  const delen = s.split("::");
  if (delen.length > 2) return null;
  const links = delen[0] ? delen[0].split(":") : [];
  const rechts = delen.length === 2 && delen[1] ? delen[1].split(":") : [];
  const ontbreekt = 8 - links.length - rechts.length;
  if (delen.length === 1 ? ontbreekt !== 0 : ontbreekt < 1) return null;
  const groepen = [...links, ...Array(delen.length === 2 ? ontbreekt : 0).fill("0"), ...rechts];
  if (groepen.length !== 8 || !groepen.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groepen.map((g) => parseInt(g, 16));
}

const v4Uit = (hoog: number, laag: number) => `${hoog >> 8}.${hoog & 255}.${laag >> 8}.${laag & 255}`;

/** Een IP-adres dat niet op het openbare internet hoort (IPv4 of IPv6). */
export function isPriveIp(ip: string): boolean {
  const s = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const soort = isIP(s);
  if (soort === 4) return ipv4Prive(s);
  if (soort !== 6) return true;
  const g = ipv6Groepen(s);
  if (!g) return true; // onleesbaar: niet openen
  const nul = (van: number, tot: number) => g.slice(van, tot).every((x) => x === 0);
  if (nul(0, 8)) return true; // ::
  if (nul(0, 7) && g[7] === 1) return true; // ::1
  // IPv4 verpakt in IPv6, in elke schrijfwijze (met punten of hexadecimaal; review 17 december 2026):
  if (nul(0, 5) && g[5] === 0xffff) return ipv4Prive(v4Uit(g[6], g[7])); // ::ffff:a.b.c.d (mapped)
  if (nul(0, 4) && g[4] === 0xffff && g[5] === 0) return ipv4Prive(v4Uit(g[6], g[7])); // ::ffff:0:a.b.c.d (translated)
  if (nul(0, 6)) return ipv4Prive(v4Uit(g[6], g[7])); // ::a.b.c.d (IPv4-compatible, verouderd)
  if (g[0] === 0x64 && g[1] === 0xff9b && nul(2, 6)) return ipv4Prive(v4Uit(g[6], g[7])); // 64:ff9b::/96 (NAT64)
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true; // 64:ff9b:1::/48, lokale NAT64
  if (g[0] === 0x2002) return ipv4Prive(v4Uit(g[1], g[2])); // 2002::/16 (6to4)
  if (g[0] === 0x2001 && g[1] === 0) return true; // 2001::/32 (Teredo): het IPv4-adres erachter is niet te toetsen
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7, unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10, link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10, site-local (verouderd)
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true; // documentatie
  if (g[0] === 0x100 && nul(1, 4)) return true; // 100::/64, discard
  return false;
}

/**
 * Mag het platform dit adres openen? Eerst de vorm, dan de DNS: elk adres waarnaar de naam wijst moet openbaar
 * zijn (één intern adres is genoeg om te weigeren). Een naam die niet op te lossen is, wordt niet geopend.
 */
export async function veiligAdres(url: string, lookup: Lookup = standaardLookup): Promise<AdresOordeel> {
  const vorm = adresVorm(url);
  if (!vorm.ok) return vorm;
  if (isIP(vorm.host)) return { ok: true };
  let adressen: Array<{ address: string }>;
  try {
    adressen = await lookup(vorm.host);
  } catch {
    return { ok: false, reden: `naam ${vorm.host} niet op te lossen` };
  }
  if (adressen.length === 0) return { ok: false, reden: `naam ${vorm.host} niet op te lossen` };
  const intern = adressen.find((a) => isPriveIp(a.address));
  if (intern) return { ok: false, reden: `${vorm.host} wijst naar een intern adres` };
  return { ok: true };
}
