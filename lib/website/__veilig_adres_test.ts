// De SSRF-wacht van de website-analyse en de landingsaudit (veilig-adres.ts). Draait via tsx, zonder netwerk: de
// DNS-lookup is nep.

import { adresVorm, isPriveIp, veiligAdres, type Lookup } from "./veilig-adres";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const dns = (map: Record<string, string[]>): Lookup => async (host) => {
  if (!(host in map)) throw new Error("ENOTFOUND");
  return map[host].map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
};

async function main() {
  console.log("interne adressen:");
  for (const ip of ["127.0.0.1", "127.1.2.3", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:a00:1", "255.255.255.255"]) {
    assert(isPriveIp(ip), `${ip} is intern`);
  }
  for (const ip of ["8.8.8.8", "172.32.0.1", "192.169.0.1", "2a00:1450:4001:80e::200e", "100.128.0.1"]) {
    assert(!isPriveIp(ip), `${ip} is openbaar`);
  }
  // Review 17 december 2026: IPv4 in IPv6 in de hexadecimale vorm, IPv4-compatible, 6to4 en Teredo.
  for (const ip of ["64:ff9b::a00:1", "64:ff9b::7f00:1", "64:ff9b::10.0.0.1", "::7f00:1", "::127.0.0.1", "2002:7f00:1::", "2002:a9fe:a9fe::1", "2001:0:4136:e378::1", "::ffff:0:a00:1", "0:0:0:0:0:ffff:7f00:1", "fec0::1"]) {
    assert(isPriveIp(ip), `${ip} is intern (verpakt of tunnel)`);
  }
  for (const ip of ["64:ff9b::808:808", "2002:808:808::1", "::ffff:8.8.8.8"]) {
    assert(!isPriveIp(ip), `${ip} is openbaar (verpakt openbaar adres)`);
  }

  console.log("vorm:");
  assert(!adresVorm("http://localhost/").ok, "localhost geweigerd");
  assert(!adresVorm("http://app.localhost/").ok, "*.localhost geweigerd");
  assert(!adresVorm("https://voorbeeld.nl:8080/").ok, "poort 8080 geweigerd");
  assert(adresVorm("https://voorbeeld.nl:443/").ok, "poort 443 mag");
  assert(!adresVorm("file:///etc/passwd").ok, "file: geweigerd");
  assert(!adresVorm("javascript:alert(1)").ok, "javascript: geweigerd");
  assert(!adresVorm("ftp://voorbeeld.nl/").ok, "ftp: geweigerd");
  assert(!adresVorm("https://user:pw@voorbeeld.nl/").ok, "inloggegevens in het adres geweigerd");
  assert(!adresVorm("http://[::1]/").ok, "IPv6-loopback als letterlijk adres geweigerd");
  assert(!adresVorm("http://169.254.169.254/latest/meta-data").ok, "metadata-adres geweigerd");
  assert(!adresVorm("geen adres").ok, "onleesbaar geweigerd");

  console.log("DNS:");
  const lookup = dns({ "winkel.example": ["93.184.216.34"], "intern.example": ["10.1.2.3"], "gemengd.example": ["93.184.216.34", "127.0.0.1"], "v6intern.example": ["fd00::5"] });
  assert((await veiligAdres("https://winkel.example/pad", lookup)).ok, "openbaar adres mag");
  assert(!(await veiligAdres("https://intern.example/", lookup)).ok, "naam die naar 10/8 wijst geweigerd");
  assert(!(await veiligAdres("https://gemengd.example/", lookup)).ok, "één intern adres in de lookup is genoeg om te weigeren");
  assert(!(await veiligAdres("https://v6intern.example/", lookup)).ok, "naam die naar fc00::/7 wijst geweigerd");
  assert(!(await veiligAdres("https://bestaatniet.example/", lookup)).ok, "onoplosbare naam geweigerd");
  assert(!(await veiligAdres("http://127.0.0.1/", lookup)).ok, "letterlijk loopback geweigerd zonder lookup");

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle veilig-adres-tests groen.");
}

void main();
