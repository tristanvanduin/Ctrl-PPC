// De telling van de uitgepakte storage-map voor de herstelproef: per bucket het aantal bestanden en
// hun bytes, uit <map>/objecten/<bucket>/... (de indeling van scripts/backup/storage-dump.mjs). De
// vergelijking met het manifest staat in lib/backup/policy.ts (verifyStorage).
import { readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { StorageTelling } from "./policy";

export function telStorageMap(storageMap: string): StorageTelling {
  const telling: StorageTelling = {};
  const objecten = join(storageMap, "objecten");
  if (!existsSync(objecten)) return telling;
  for (const bucket of readdirSync(objecten).sort()) {
    const t = { objecten: 0, bytes: 0 };
    const loop = (map: string): void => {
      for (const naam of readdirSync(map)) {
        const pad = join(map, naam);
        const s = statSync(pad);
        if (s.isDirectory()) loop(pad);
        else { t.objecten += 1; t.bytes += s.size; }
      }
    };
    loop(join(objecten, bucket));
    telling[bucket] = t;
  }
  return telling;
}
