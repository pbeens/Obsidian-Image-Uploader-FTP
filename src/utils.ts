// src/utils.ts
import { createHash } from "crypto";

export function md5OfBuffer(buf: Buffer): string {
  return createHash("md5").update(buf).digest("hex");
}

/** Given an original filename, return <md5>_MD5.<lower-ext> */
export function hashedFilename(md5: string, originalName: string) {
  const dot = originalName.lastIndexOf(".");
  const ext = dot >= 0 ? originalName.slice(dot + 1).toLowerCase() : "";
  return ext ? `${md5}_MD5.${ext}` : `${md5}_MD5`;
}


export function posixJoin(...parts: string[]) {
  return parts
    .map((p) => p.replace(/\\/g, "/"))
    .join("/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "");
}

export function normalizeFilename(name: string, lowercase = true) {
  const dot = name.lastIndexOf(".");
  const base = (dot >= 0 ? name.slice(0, dot) : name).trim()
    .replace(/\s+/g, "-")            // spaces -> hyphens
    .replace(/[^A-Za-z0-9._-]/g, ""); // strip risky chars
  const ext = dot >= 0 ? name.slice(dot + 1) : "";
  const finalBase = lowercase ? base.toLowerCase() : base;
  return ext ? `${finalBase}.${ext.toLowerCase()}` : finalBase;
}

export function ensureNoTrailingSlash(s: string) {
  return s.replace(/\/+$/, "");
}
export function ensureNoLeadingSlash(s: string) {
  return s.replace(/^\/+/, "");
}
