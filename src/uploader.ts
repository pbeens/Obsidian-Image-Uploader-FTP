// src/uploader.ts
import type { App, TFile } from "obsidian";
import * as ftp from "basic-ftp";
import { Readable } from "stream";
import {
  ensureNoLeadingSlash,
  ensureNoTrailingSlash,
  md5OfBuffer,
  hashedFilename,
  toForwardSlashes,
  normalizeLocalFolder,
  isUnderUploaded,
} from "./utils";

/** Minimal settings shape this module needs (matches settings.tsx) */
interface Ctx {
  ftpHost: string;
  ftpUser: string;
  ftpRemotePath: string; // relative to login dir; no leading slash
  baseUrl: string;       // public base URL; no trailing slash
  localFolder: string;   // e.g. "Images"
  preserveSubfolders?: boolean; // default true
}

/** A single planned upload */
export interface PlanItem {
  file: TFile;          // vault file
  localRelPath: string; // path under localFolder (forward slashes)
  remoteRelPath: string;// remote path under ftpRemotePath (forward slashes)
  publicUrl: string;    // final https URL
  md5: string;          // checksum used in file name
  ext: string;          // normalized extension with dot (".png")
}

/* ----------------- helpers ----------------- */

function normSlash(s: string) { return toForwardSlashes(s); }

function isImageFile(f: TFile): boolean {
  const ext = f.extension?.toLowerCase();
  return !!ext && ["png","jpg","jpeg","gif","svg","webp","avif","bmp"].includes(ext);
}

async function cdToBase(client: ftp.Client, baseInput: string) {
  const rel = ensureNoLeadingSlash(ensureNoTrailingSlash(baseInput));
  try { await client.cd(rel); return; } catch {}
  await client.cd("/" + rel);
}

async function remoteExists(client: ftp.Client, relPath: string): Promise<boolean> {
  try {
    await client.size(relPath);
    return true;
  } catch {
    return false;
  }
}

/* ----------------- plan builder ----------------- */
/**
 * Build a plan of what to upload:
 * - Scans vault for images under localFolder (excluding <localFolder>/_uploaded/**)
 * - Computes md5 and final remote name <md5>_MD5.<ext>
 * - Preserves subfolders if preserveSubfolders is true (default)
 */
export async function buildPlan(app: App, settings: Ctx): Promise<PlanItem[]> {
  const localFolder = normalizeLocalFolder(settings.localFolder);
  const preserveSubfolders = settings.preserveSubfolders ?? true;

  // Collect candidate images under localFolder, excluding <localFolder>/_uploaded/**
  const candidates = app.vault.getFiles().filter((f) => {
    const p = normSlash(f.path);
    if (!isImageFile(f)) return false;
    if (!(p === localFolder || p.startsWith(`${localFolder}/`))) return false;
    if (isUnderUploaded(localFolder, p)) return false;   // ← ignore archive subtree
    return true;
  });

  const items: PlanItem[] = [];
  for (const file of candidates) {
    const bin = await app.vault.readBinary(file);
    const md5 = md5OfBuffer(Buffer.from(bin));
    const ext = `.${file.extension.toLowerCase()}`;
    const hashed = hashedFilename(md5, file.name); // <md5>_MD5.<ext>

    // local relative path under localFolder
    const localRelPath = file.path === localFolder ? file.name : file.path.slice(localFolder.length + 1);

    // remote rel path (preserve subfolders if enabled)
    let remoteRelPath = hashed;
    if (preserveSubfolders) {
      const dirRel = localRelPath.split("/").slice(0, -1).join("/");
      if (dirRel) remoteRelPath = `${dirRel}/${hashed}`;
    }
    remoteRelPath = normSlash(remoteRelPath).replace(/^\/+/, "");

    // public URL
    const baseUrl = ensureNoTrailingSlash(settings.baseUrl);
    const publicUrl = `${baseUrl}/${remoteRelPath}`;

    items.push({
      file,
      localRelPath: normSlash(localRelPath),
      remoteRelPath,
      publicUrl,
      md5,
      ext,
    });
  }

  return items;
}

/* ----------------- dry run report ----------------- */
/**
 * Write dryrun.log showing:
 * - Initial PWD (if server check enabled)
 * - Base PWD after cd
 * - One line per image: LOCAL -> REMOTE -> URL -> STATUS (NEW|EXISTS|UNKNOWN)
 * If password is omitted/empty, skips server checks and marks as UNKNOWN.
 */
export async function dryRunWriteReport(
  app: App,
  plan: PlanItem[],
  settings: Ctx,
  password?: string
) {
  const lines: string[] = [];
  lines.push("DRY RUN REPORT");
  lines.push(`Date: ${new Date().toISOString()}`);
  lines.push(`Local folder: ${settings.localFolder}`);
  lines.push(`Remote base path (relative to login): ${ensureNoLeadingSlash(settings.ftpRemotePath)}`);
  lines.push(`Public base URL: ${ensureNoTrailingSlash(settings.baseUrl)}`);

  let initialPwd = "(not checked)";
  let basePwd = "(not checked)";

  let client: ftp.Client | null = null;
  const pwd = (password ?? "").trim();

  if (pwd.length > 0) {
    try {
      client = new ftp.Client();
      client.ftp.verbose = false;
      await client.access({
        host: settings.ftpHost,
        user: settings.ftpUser,
        password: pwd,
        port: 21,
        secure: true,
        secureOptions: { rejectUnauthorized: false },
      });
      initialPwd = await client.pwd().catch(() => "(pwd failed)") as string;
      await cdToBase(client, settings.ftpRemotePath);
      basePwd = await client.pwd().catch(() => "(pwd failed)") as string;
    } catch {
      if (client) client.close();
      client = null;
    }
  }

  lines.push(`Server check: ${client ? "ENABLED (status = NEW|EXISTS)" : "DISABLED (status = UNKNOWN)"}`);
  lines.push("");
  lines.push("Format:");
  lines.push("LOCAL -> REMOTE -> URL -> STATUS");
  lines.push("----------------------------------------");
  if (client) {
    lines.push(`Initial PWD: ${initialPwd}`);
    lines.push(`Base PWD after cd: ${basePwd}`);
    lines.push("");
  }

  if (client) {
    for (const p of plan) {
      const status = (await remoteExists(client, p.remoteRelPath)) ? "EXISTS" : "NEW";
      lines.push(`${settings.localFolder}/${p.localRelPath} -> ${p.remoteRelPath} -> ${p.publicUrl} -> ${status}`);
    }
    client.close();
  } else {
    for (const p of plan) {
      lines.push(`${settings.localFolder}/${p.localRelPath} -> ${p.remoteRelPath} -> ${p.publicUrl} -> UNKNOWN`);
    }
  }

  // Write dryrun.log into the plugin directory
  const logPath = ".obsidian/plugins/obsidian-image-uploader-ftp/dryrun.log";
  await app.vault.adapter.write(logPath, lines.join("\n"));
}

/* ----------------- upload (FTPS) ----------------- */
/**
 * Upload via FTPS (TLS), skipping files that already exist by hash-name.
 * - Ensures subfolders (dirnames of remoteRelPath) exist via ensureDir().
 * - Uploads from in-memory buffer (read from vault).
 * Returns { uploaded, skipped }.
 */
export async function uploadFTPS(
  app: App,
  plan: PlanItem[],
  settings: Ctx,
  password: string
): Promise<{ uploaded: number; skipped: number }> {
  const client = new ftp.Client();
  client.ftp.verbose = false;

  try {
    const pwd = (password ?? "").trim();
    if (!pwd) throw new Error("Missing FTP password.");

    await client.access({
      host: settings.ftpHost,
      user: settings.ftpUser,
      password: pwd,
      port: 21,
      secure: true,
      secureOptions: { rejectUnauthorized: false },
    });

    // cd into base
    await cdToBase(client, settings.ftpRemotePath);

    let uploaded = 0;
    let skipped = 0;

    for (const item of plan) {
      // Skip if remote already has it
      if (await remoteExists(client, item.remoteRelPath)) {
        skipped++;
        continue;
      }

      // Ensure remote subfolder exists if any
      const dir = item.remoteRelPath.split("/").slice(0, -1).join("/");
      if (dir) {
        await client.ensureDir(dir).catch(() => {});
      }

      // Upload from buffer
      const data = Buffer.from(await app.vault.readBinary(item.file));
      const stream = Readable.from(data);
      await client.uploadFrom(stream, item.remoteRelPath);

      uploaded++;
    }

    return { uploaded, skipped };
  } finally {
    client.close();
  }
}
