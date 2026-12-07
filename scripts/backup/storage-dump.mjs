// De bestanden in Supabase Storage voor de dagelijkse back-up (sinds 7 december 2026).
//
// WAAROM. pg_dump ziet alleen storage.objects, de METADATA; de bestanden zelf (rapport- en
// analyse-PDF's en klantlogo's in client-files, bureaulogo's in agency-logos) staan in de
// objectopslag van Supabase, buiten Postgres. Tot deze stap waren ze na een verloren project weg.
//
// WAT HIJ DOET. Via de Storage-API met de service-rolsleutel:
//   1. GET  /storage/v1/bucket                      alle buckets met hun instellingen
//   2. POST /storage/v1/object/list/<bucket>        per bucket alle objecten, recursief door de
//                                                   mappen (een map is een regel zonder id), per
//                                                   1000 gepagineerd
//   3. GET  /storage/v1/object/<bucket>/<pad>       elk object, ook in een privébucket
// en schrijft naar <doelmap>:
//   buckets.json            de buckets zoals de API ze geeft (publiek, groottegrens, mime-types)
//   objecten/<bucket>/<pad> de bestanden
// Op stdout de samenvatting voor het manifest: per bucket het aantal objecten en de bytes.
//
// DE TEGENPROEF. Met --tabel <json> (per bucket het aantal rijen in storage.objects, door dump.sh
// met psql gelezen) eist hij dat er per bucket evenveel bestanden zijn opgehaald als de tabel
// telt. Zonder dat zou een fout in de paginering of de mapwandeling een back-up opleveren die
// stil bestanden mist. Wijkt het af: exit 1, en de dump faalt.
//
// Geen afhankelijkheden: node 20+ (fetch). Omgeving: SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY.
// Gebruik: node scripts/backup/storage-dump.mjs <doelmap> [--tabel <storage-tabel.json>]
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const PAGINA = 1000;

/**
 * De headers voor de Storage-API. Een legacy service_role-sleutel is een JWT en gaat in apikey en
 * Authorization. Een nieuwe geheime sleutel (sb_secret_...) is geen JWT: alleen in apikey, de
 * gateway van Supabase maakt er zelf een token van.
 */
export function storageHeaders(sleutel) {
  return sleutel.startsWith("sb_secret_") ? { apikey: sleutel } : { apikey: sleutel, Authorization: `Bearer ${sleutel}` };
}

/** Een objectpad als URL-deel: elk segment gecodeerd, de schuine strepen blijven. */
export function codeerPad(pad) {
  return pad.split("/").map(encodeURIComponent).join("/");
}

/** Een objectnaam die buiten de doelmap zou schrijven, weigeren in plaats van volgen. */
export function veiligPad(pad) {
  if (!pad || pad.startsWith("/") || pad.split("/").some((s) => s === ".." || s === ".")) {
    throw new Error(`objectnaam niet veilig als bestandspad: ${JSON.stringify(pad)}`);
  }
  return pad;
}

async function json(res, wat) {
  if (!res.ok) throw new Error(`${wat}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Alle buckets. */
/**
 * Alleen de oorsprong van SUPABASE_URL (schema, host, poort). Een secret met een pad erachter, zoals
 * de Data API-URL `https://<ref>.supabase.co/rest/v1/`, stuurde `/storage/v1/bucket` naar PostgREST:
 * de dump van 7 december 2026 faalde zo met PGRST125 "Invalid path specified in request URL".
 * Leeg of geen geldige URL: "" (main stopt dan met de gebruiksregel).
 */
export function supabaseBasis(ruw) {
  try { return new URL(String(ruw ?? "").trim()).origin; } catch { return ""; }
}

export async function leesBuckets(fetchFn, basis, headers) {
  return json(await fetchFn(`${basis}/storage/v1/bucket`, { headers }), "buckets lezen");
}

/**
 * Alle objecten van een bucket, recursief. Een regel zonder id is een map; daar gaat hij in.
 * Geeft [{ pad, bytes }] met bytes uit metadata.size, of null als Storage geen grootte opgeeft.
 * dumpStorage legt elke download daartegen (live 7 december 2026: alle 91 objecten hebben een size).
 */
export async function lijstBucket(fetchFn, basis, headers, bucket, prefix = "") {
  const uit = [];
  for (let offset = 0; ; offset += PAGINA) {
    const regels = await json(await fetchFn(`${basis}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ prefix, limit: PAGINA, offset, sortBy: { column: "name", order: "asc" } }),
    }), `objecten van ${bucket}/${prefix} lezen`);
    for (const r of regels) {
      const pad = prefix ? `${prefix}/${r.name}` : r.name;
      if (r.id == null) uit.push(...(await lijstBucket(fetchFn, basis, headers, bucket, pad)));
      else {
        const size = r.metadata?.size;
        uit.push({ pad, bytes: size == null || !Number.isFinite(Number(size)) ? null : Number(size) });
      }
    }
    if (regels.length < PAGINA) return uit;
  }
}

/**
 * Per bucket het aantal opgehaalde objecten tegen het aantal rijen in storage.objects. Geeft de
 * afwijkingen als zinnen; leeg is in orde. Een bucket die aan een kant ontbreekt telt als 0.
 */
export function vergelijkMetTabel(samenvatting, tabel) {
  const afwijkingen = [];
  const namen = new Set([...samenvatting.buckets.map((b) => b.naam), ...Object.keys(tabel)]);
  for (const naam of [...namen].sort()) {
    const opgehaald = samenvatting.buckets.find((b) => b.naam === naam)?.objecten ?? 0;
    const inTabel = Number(tabel[naam] ?? 0);
    if (opgehaald !== inTabel) afwijkingen.push(`${naam}: ${opgehaald} opgehaald, ${inTabel} in storage.objects`);
  }
  return afwijkingen;
}

/** De hele dump: buckets, objecten, bestanden, samenvatting. */
export async function dumpStorage({ fetchFn = fetch, basis, sleutel, doel, schrijf = writeFile, maakMap = mkdir }) {
  const headers = storageHeaders(sleutel);
  const buckets = await leesBuckets(fetchFn, basis, headers);
  await maakMap(doel, { recursive: true });
  await schrijf(join(doel, "buckets.json"), JSON.stringify(buckets, null, 2));
  const samenvatting = { meegenomen: true, buckets: [], objecten: 0, bytes: 0 };
  for (const b of [...buckets].sort((x, y) => String(x.id).localeCompare(String(y.id)))) {
    const bucket = String(b.id);
    veiligPad(bucket);
    const objecten = await lijstBucket(fetchFn, basis, headers, bucket);
    let bytes = 0;
    for (const o of objecten) {
      const res = await fetchFn(`${basis}/storage/v1/object/${encodeURIComponent(bucket)}/${codeerPad(o.pad)}`, { headers });
      if (!res.ok) throw new Error(`object ${bucket}/${o.pad} ophalen: HTTP ${res.status}`);
      const inhoud = Buffer.from(await res.arrayBuffer());
      // Tegen de grootte die Storage zelf opgeeft. Zonder deze toets telt het manifest wat er
      // gedownload is, en de herstelproef telt dezelfde tar na: een afgebroken stream die fetch
      // niet als fout meldt, zou dan aan beide kanten even kort zijn en nergens opvallen.
      if (o.bytes != null && inhoud.length !== o.bytes) {
        throw new Error(`object ${bucket}/${o.pad} onvolledig: ${inhoud.length} bytes ontvangen, Storage zegt ${o.bytes}`);
      }
      const pad = join(doel, "objecten", bucket, veiligPad(o.pad));
      await maakMap(dirname(pad), { recursive: true });
      await schrijf(pad, inhoud);
      bytes += inhoud.length;
    }
    samenvatting.buckets.push({
      naam: bucket,
      publiek: b.public === true,
      objecten: objecten.length,
      bytes,
      file_size_limit: b.file_size_limit ?? null,
      allowed_mime_types: b.allowed_mime_types ?? null,
    });
    samenvatting.objecten += objecten.length;
    samenvatting.bytes += bytes;
  }
  return samenvatting;
}

async function main() {
  const [doel, vlag, tabelPad] = process.argv.slice(2);
  const basis = supabaseBasis(process.env.SUPABASE_URL);
  const sleutel = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!doel || !basis || !sleutel || (vlag && vlag !== "--tabel") || (vlag && !tabelPad)) {
    console.error("Gebruik: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node storage-dump.mjs <doelmap> [--tabel <json>]");
    process.exit(2);
  }
  const samenvatting = await dumpStorage({ basis, sleutel, doel });
  if (tabelPad) {
    const { readFile } = await import("node:fs/promises");
    const afwijkingen = vergelijkMetTabel(samenvatting, JSON.parse(await readFile(tabelPad, "utf8")));
    if (afwijkingen.length > 0) {
      console.error(`::error title=Storage onvolledig::De opgehaalde objecten kloppen niet met storage.objects: ${afwijkingen.join("; ")}`);
      process.exit(1);
    }
  }
  console.error(`storage: ${samenvatting.buckets.length} buckets, ${samenvatting.objecten} objecten, ${samenvatting.bytes} bytes`);
  process.stdout.write(JSON.stringify(samenvatting));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`::error title=Storage-dump mislukt::${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
