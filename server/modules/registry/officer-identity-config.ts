import { z } from "zod";
import { currentOfficerTerm } from "@shared/heritage/content";
import {
  ObjectNotFoundError,
  ObjectStorageService,
} from "../../integrations/object-storage/objectStorage";
import { logObjectStorageFailure } from "../../lib/safe-logging";
import { normalizeNameForComparison } from "./alumni-match";

const identitiesSchema = z.array(
  z.object({ name: z.string().trim().min(1), memberId: z.string().uuid() }).strict(),
);
const objects = new ObjectStorageService();
const maxBytes = 32 * 1024;
let cached:
  { path: string; expires: number; result: Promise<ReadonlyMap<string, string>> } | undefined;

export function officerIdentityPath(environment: "development" | "production", term: number) {
  return `/objects/registry/${environment}/officer-identities/${term}.json`;
}

async function loadIdentities(path: string): Promise<ReadonlyMap<string, string>> {
  try {
    const file = await objects.getObjectEntityFile(path);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of file.createReadStream()) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("Officer identity configuration exceeds size limit");
      chunks.push(Buffer.from(chunk));
    }
    const entries = identitiesSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const ids = new Map<string, string>();
    for (const { name, memberId } of entries) {
      const key = normalizeNameForComparison(name);
      if (ids.has(key)) throw new Error("Duplicate officer identity");
      ids.set(key, memberId);
    }
    return ids;
  } catch (error) {
    if (!(error instanceof ObjectNotFoundError)) {
      logObjectStorageFailure("download", error, { resource: "officer-identities" });
    }
    // An unavailable binding leaves the ambiguous office unassigned.
    return new Map();
  }
}

export function readOfficerIdentityBindings() {
  const environment = process.env.REPLIT_DEPLOYMENT === "1" ? "production" : "development";
  const path = officerIdentityPath(environment, currentOfficerTerm);
  if (!cached || cached.path !== path || cached.expires <= Date.now()) {
    cached = { path, expires: Date.now() + 60_000, result: loadIdentities(path) };
  }
  return cached.result;
}
