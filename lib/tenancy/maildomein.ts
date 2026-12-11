// Het e-maildomein van een adres: of het een bureaudomein kan zijn, en welke bureaunaam we erbij voorstellen.
// Besluit eigenaar (10 december 2026): "Gratis/publieke maildomeinen (gmail.com, hotmail.com, outlook.com,
// live.nl, icloud.com, yahoo, ziggo, kpnmail, etc.) tellen nooit als bureaudomein", en de bureaunaam na het
// bevestigen is "voorgevuld uit het e-maildomein (naam@bureauxyz.nl -> "Bureauxyz"; bij een gratis maildomein
// leeg)". Gebruikt door het aansluitverzoek (lib/tenancy/aansluiten.ts) en het scherm "Hoe heet je bureau?".
//
// De lijst is bewust ruim: een gratis domein dat ontbreekt, zou iedereen met dat domein een "Hoor je bij ...?"
// laten zien voor het bureau van één beheerder met een privéadres. Een bedrijfsdomein dat ten onrechte op de
// lijst staat, kost alleen de vraag (er komt dan gewoon een eigen bureau). Twijfel: op de lijst.

/** Exacte gratis domeinen. Kleine letters. */
export const GRATIS_DOMEINEN: ReadonlySet<string> = new Set([
  // Internationaal
  "gmail.com", "googlemail.com", "icloud.com", "me.com", "mac.com", "msn.com", "aol.com", "aim.com",
  "ymail.com", "rocketmail.com", "mail.com", "email.com", "proton.me", "protonmail.com", "protonmail.ch", "pm.me",
  "tutanota.com", "tutanota.de", "tuta.io", "zoho.com", "zohomail.com", "fastmail.com", "fastmail.fm", "hey.com",
  "web.de", "t-online.de", "freenet.de", "orange.fr", "free.fr", "laposte.net", "libero.it", "mail.ru",
  "inbox.com", "hushmail.com", "qq.com", "163.com", "naver.com",
  "posteo.de", "posteo.net", "mailbox.org", "duck.com", "btinternet.com", "comcast.net", "seznam.cz", "wp.pl",
  "o2.pl", "onet.pl", "interia.pl", "centrum.cz", "virgilio.it", "alice.it", "sfr.fr", "wanadoo.fr", "bluewin.ch",
  "gmx.at", "a1.net", "verizon.net", "att.net", "sbcglobal.net", "cox.net", "shaw.ca", "rogers.com", "sky.com",
  "virginmedia.com", "talktalk.net", "bigpond.com", "optusnet.com.au", "tiscali.it", "tiscali.co.uk", "rediffmail.com",
  "126.com", "sina.com", "daum.net", "hanmail.net", "rambler.ru", "bk.ru", "list.ru", "inbox.ru", "ukr.net",
  "skiff.com", "startmail.com", "runbox.com", "disroot.org", "riseup.net", "yeah.net",
  // Nederland
  "ziggo.nl", "kpnmail.nl", "kpnplanet.nl", "planet.nl", "home.nl", "hetnet.nl", "casema.nl", "chello.nl",
  "upcmail.nl", "xs4all.nl", "telfort.nl", "tele2.nl", "online.nl", "quicknet.nl", "zeelandnet.nl", "solcon.nl",
  "caiway.nl", "kabelfoon.nl", "onsbrabantnet.nl", "lycos.nl", "versatel.nl", "wxs.nl", "zonnet.nl", "12move.nl",
  "freeler.nl", "tiscali.nl", "vodafonemail.nl", "delta.nl", "kpn.com",
  // België
  "skynet.be", "telenet.be", "proximus.be", "scarlet.be", "pandora.be", "belgacom.net",
]);

/** Gratis aanbieders met een domein per land (hotmail.com, hotmail.nl, outlook.be, yahoo.co.uk, gmx.de ...). */
const GRATIS_MERKEN = ["hotmail", "outlook", "live", "yahoo", "gmx", "yandex", "windowslive", "passport"];

/** Het domein van een adres (alles na de laatste @), in kleine letters, of null. */
export function maildomein(email: string | null | undefined): string | null {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at <= 0 || at === e.length - 1) return null;
  const d = e.slice(at + 1);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return null;
  return d;
}

/**
 * Gedeelde instellingsdomeinen (review 10 december 2026): een universiteit of hogeschool deelt één domein met
 * duizenden mensen die niets met elkaar te maken hebben. Te herkennen aan het topleveldomein (.edu, .ac.<land>,
 * .edu.<land>) of een studentensubdomein. Een Nederlandse universiteit (uva.nl, tudelft.nl) valt hier niet onder;
 * die herkent geen regel, zie de open punten.
 */
function isInstellingsdomein(labels: readonly string[]): boolean {
  const n = labels.length;
  if (labels[n - 1] === "edu") return true;
  if (n >= 3 && (labels[n - 2] === "ac" || labels[n - 2] === "edu")) return true;
  return labels.slice(0, -2).some((l) => l === "student" || l === "students" || l === "stud");
}

/** Is dit een gratis of publiek maildomein? Een onleesbaar domein telt ook als niet-bureau. */
export function isGratisDomein(domein: string | null | undefined): boolean {
  if (!domein) return true;
  const d = domein.toLowerCase();
  if (GRATIS_DOMEINEN.has(d)) return true;
  const labels = d.split(".");
  if (isInstellingsdomein(labels)) return true;
  // hotmail.nl, outlook.co.uk, yahoo.com.au, gmx.net: het merk is het eerste label van het geregistreerde domein.
  return GRATIS_MERKEN.includes(labels[0]) && labels.length <= 3;
}

/** Het domein, mits het een bureaudomein kan zijn (geen gratis aanbieder). */
export function bureaudomein(email: string | null | undefined): string | null {
  const d = maildomein(email);
  return d && !isGratisDomein(d) ? d : null;
}

const TWEEDE_NIVEAU = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);

/**
 * De voorgestelde bureaunaam uit het e-mailadres: naam@bureauxyz.nl -> "Bureauxyz", naam@mail.bureau-xyz.co.uk
 * -> "Bureau xyz". Leeg bij een gratis of onleesbaar domein: dan weten we niets.
 */
export function bureaunaamUitDomein(email: string | null | undefined): string {
  const d = bureaudomein(email);
  if (!d) return "";
  const labels = d.split(".");
  labels.pop(); // het topleveldomein
  if (labels.length > 1 && TWEEDE_NIVEAU.has(labels[labels.length - 1])) labels.pop();
  const kern = labels[labels.length - 1] ?? "";
  const woorden = kern.replace(/[-_]+/g, " ").trim();
  if (woorden.length < 2) return "";
  return woorden.charAt(0).toUpperCase() + woorden.slice(1);
}
