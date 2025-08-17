// src/cleanup.ts
import type { App, TFile } from "obsidian";
import ftp from "basic-ftp";
import {
  md5OfBuffer,
  hashedFilename,
  ensureNoLeadingSlash,
  ensureNoTrailingSlash,
} from "./utils";

export interface VerifyArchiveSettings {
  ftpHost: string;
  ftpUser: string;
  ftpRemotePath: string; // relative to login dir (no leading slash), e.g. "Obsidian-Notes/Images"
  baseUrl: string;
  localFolder: string;   // e.g., "Images"
  preserveSubfolders?: boolean; // default true
}

/** Simple helpers reused from uploader flow */
async function pwd(client: ftp.Client): Promise<string> {
  try { return await client.pwd(); } catch { return "(pwd failed)"; }
}
async function cdToBase(client: ftp.Client, baseInput: string) {
  const rel = ensureNoLeadingSlash(ensureNoTrailingSlash(baseInput));
  try { await client.cd(rel); return; } catch {}
  const abs = "/" + rel;
  await client.cd(abs);
}
async function remoteExists(client: ftp.Client, relPath: string): Promise<boolean> {
  try { await client.size(relPath); return true; } catch { return false; }
}

/**
 * Move local images from Images/... to Images/_uploaded/...,
 * preserving original subfolders and filenames.
 * Skips anything already in _uploaded.
 */
export async function archiveLocalImages(app: App, opts: {
  localFolder: string;
  archiveFolder?: string;
  imageExts?: string[];
}) {
  const localFolder = (opts.localFolder || "Images").replace(/^[\\/]+|[\\/]+$/g, "");
  const archiveFolder = (opts.archiveFolder || "_uploaded").replace(/^[\\/]+|[\\/]+$/g, "");
  const IMG_EXT = new Set(
    (opts.imageExts ?? ["png","jpg","jpeg","gif","svg","webp","avif","bmp"]).map(e => e.toLowerCase())
  );

  const files = app.vault.getFiles().filter(f => {
    if (f.path === localFolder || f.path.startsWith(localFolder + "/")) {
      if (f.extension && IMG_EXT.has(f.extension.toLowerCase())) {
        if (f.path.startsWith(`${localFolder}/${archiveFolder}/`)) return false;
        return true;
      }
    }
    return false;
  });

  let moved = 0;
  const ensured = new Set<string>();

  for (const f of files) {
    const rel = f.path === localFolder ? f.name : f.path.slice(localFolder.length + 1);
    const dest = `${localFolder}/${archiveFolder}/${rel}`.replace(/\/+/g, "/");
    const dir = dest.split("/").slice(0, -1).join("/");
    if (dir && !ensured.has(dir)) {
      try {
        if (!(await app.vault.adapter.exists(dir))) {
          await app.vault.adapter.mkdir(dir);
        }
      } catch {}
      ensured.add(dir);
    }
    try { await app.vault.rename(f, dest); moved++; } catch (e) { console.error(`Failed to move ${f.path} -> ${dest}`, e); }
  }

  return { moved, total: files.length, archiveRoot: `${localFolder}/${archiveFolder}` };
}

/**
 * Verified archive:
 *  - Prompts for password (caller passes it in),
 *  - Connects to FTP,
 *  - Confirms each image's hash-named target exists remotely,
 *  - Moves ONLY verified ones to Images/_uploaded,
 *  - Leaves missing ones in place.
 */
export async function verifyAndArchiveLocalImages(
  app: App,
  settings: VerifyArchiveSettings,
  password: string
) {
  const localFolder = settings.localFolder.replace(/^[\\/]+|[\\/]+$/g, "");
  const archiveRoot = `${localFolder}/_uploaded`;
  const IMG_EXT = new Set(["png","jpg","jpeg","gif","svg","webp","avif","bmp"]);

  // Collect candidates (skip anything already in _uploaded)
  const files = app.vault.getFiles().filter(f => {
    if (f.path === localFolder || f.path.startsWith(localFolder + "/")) {
      if (f.path.startsWith(`${localFolder}/_uploaded/`)) return false;
      return IMG_EXT.has(f.extension.toLowerCase());
    }
    return false;
  });

  // Connect to FTP
  const client = new ftp.Client();
  client.ftp.verbose = false;
  await client.access({
    host: settings.ftpHost,
    user: settings.ftpUser,
    password,
    port: 21,
    secure: true,
    secureOptions: { rejectUnauthorized: false }
  });

  let verified = 0;
  let moved = 0;
  let missing = 0;
  const ensured = new Set<string>();

  try {
    await cdToBase(client, settings.ftpRemotePath);

    for (const f of files) {
      const rel = f.path === localFolder ? f.name : f.path.slice(localFolder.length + 1);
      // Compute hash-based remote name to check
      const data = Buffer.from(await app.vault.readBinary(f));
      const md5 = md5OfBuffer(data);
      const hashName = hashedFilename(md5, f.name);
      const dirRel = (settings.preserveSubfolders ?? true) ? rel.split("/").slice(0, -1).join("/") : "";
      const remoteRel = dirRel ? `${dirRel}/${hashName}`.replace(/^\/+/, "") : hashName;

      const exists = await remoteExists(client, remoteRel);
      if (!exists) { missing++; continue; }

      verified++;

      // Ensure local archive subdirectory exists
      const dest = `${archiveRoot}/${rel}`.replace(/\/+/g, "/");
      const dir = dest.split("/").slice(0, -1).join("/");
      if (dir && !ensured.has(dir)) {
        try { if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir); } catch {}
        ensured.add(dir);
      }

      // Move (rename) locally
      try {
        await app.vault.rename(f, dest);
        moved++;
      } catch (e) {
        console.error(`Failed to move ${f.path} -> ${dest}`, e);
      }
    }
  } finally {
    client.close();
  }

  return { candidates: files.length, verified, moved, missing, archiveRoot };
}
