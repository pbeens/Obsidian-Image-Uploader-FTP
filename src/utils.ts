// src/utils.ts
import crypto from "crypto";

/** Convert backslashes to forward slashes and collapse duplicates */
export function toForwardSlashes(s: string): string {
  return String(s || "").replace(/\\/g, "/").replace(/\/{2,}/g, "/");
}

/** Join using forward slashes (safe across OS) */
export function posixJoin(...parts: string[]): string {
  return toForwardSlashes(parts.filter(Boolean).join("/"));
}

/** Remove any leading slash */
export function ensureNoLeadingSlash(s: string): string {
  return toForwardSlashes(s).replace(/^\/+/, "");
}

/** Remove any trailing slash */
export function ensureNoTrailingSlash(s: string): string {
  return toForwardSlashes(s).replace(/\/+$/, "");
}

/** Normalize the local images folder (e.g., "Images") */
export function normalizeLocalFolder(localFolder: string): string {
  const lf = toForwardSlashes(localFolder || "Images");
  return lf.replace(/^\/+|\/+$/g, "") || "Images";
}

/**
 * Return true if `fullPath` is exactly the archive folder or inside it:
 *   <LocalFolder>/_uploaded[/...]
 */
export function isUnderUploaded(localFolder: string, fullPath: string): boolean {
  const lf = normalizeLocalFolder(localFolder);
  const p = toForwardSlashes(fullPath);
  const uploaded = `${lf}/_uploaded`;
  return p === uploaded || p.startsWith(`${uploaded}/`);
}

/** Compute MD5 of a Buffer and return hex string */
export function md5OfBuffer(buf: Buffer): string {
  return crypto.createHash("md5").update(buf).digest("hex");
}

/**
 * Build "<md5>_MD5.<ext>" using the original file's extension.
 * - Keeps the original extension (lowercased)
 * - If no extension, returns "<md5>_MD5" (no dot)
 */
export function hashedFilename(md5: string, originalName: string): string {
  const m = String(originalName || "").match(/\.([A-Za-z0-9]+)$/);
  const ext = m ? `.${m[1].toLowerCase()}` : "";
  return `${md5}_MD5${ext}`;
}

/* ------------------------------------------------------------------
   OPTIONAL: filesystem-based image discovery for tooling/scripts.
   Obsidian code paths should prefer vault APIs. This helper keeps
   the "_uploaded" exclusion if you happen to use it outside the vault.
------------------------------------------------------------------- */

import fs from "fs";
import path from "path";

const IMAGE_EXT_RX = /\.(png|jpe?g|gif|bmp|svg|webp|avif)$/i;

/**
 * Recursively collect image file paths under `baseFolder`, excluding the
 * archive subtree "<baseFolder>/_uploaded/**".
 *
 * NOTE: This walks the local filesystem. For vault-aware code, use
 * `app.vault.getFiles()` and filter with `isUnderUploaded(...)`.
 */
export function getAllImageFiles(baseFolder: string): string[] {
  const root = toForwardSlashes(baseFolder || "Images");
  const results: string[] = [];

  function isDirUnderUploadedAbs(dirAbs: string) {
    const dir = toForwardSlashes(dirAbs).replace(/\/+$/, "");
    const uploadedAbs = toForwardSlashes(path.join(root, "_uploaded"));
    return dir === uploadedAbs || dir.startsWith(`${uploadedAbs}/`);
  }

  function walk(dirAbs: string) {
    if (!fs.existsSync(dirAbs)) return;
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    for (const ent of entries) {
      const fullAbs = path.join(dirAbs, ent.name);
      if (ent.isDirectory()) {
        if (isDirUnderUploadedAbs(fullAbs)) continue; // skip _uploaded/**
        walk(fullAbs);
      } else {
        if (IMAGE_EXT_RX.test(ent.name)) {
          results.push(toForwardSlashes(fullAbs));
        }
      }
    }
  }

  walk(root);
  return results;
}
