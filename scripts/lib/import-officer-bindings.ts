import { z } from "zod";
import { ObjectStorageService } from "../../server/integrations/object-storage/objectStorage";
import { normalizeNameForComparison } from "../../server/modules/registry/alumni-match";

// Only the initial development import consumes the previously confirmed binding.
export async function readDevelopmentOfficerBindings(term: number) {
  const path = `/objects/registry/development/officer-identities/${term}.json`;
  const file = await new ObjectStorageService().getObjectEntityFile(path);
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of file.createReadStream()) {
    bytes += chunk.length;
    if (bytes > 32 * 1024) throw new Error("Officer identity configuration exceeds size limit");
    chunks.push(Buffer.from(chunk));
  }
  const entries = z
    .array(z.object({ name: z.string().trim().min(1), memberId: z.string().uuid() }).strict())
    .parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  const ids = new Map<string, string>();
  for (const entry of entries) {
    const name = normalizeNameForComparison(entry.name);
    if (ids.has(name)) throw new Error("Duplicate officer identity");
    ids.set(name, entry.memberId);
  }
  return ids;
}
