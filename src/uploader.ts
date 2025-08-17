// src/uploader.ts
import type { App, TFile } from "obsidian";
import ftp from "basic-ftp";
import { Readable } from "stream";
import {
  posixJoin,
  ensureNoTrailingSlash,
  ensureNoLeadingSlash,
  md5OfBuffer,
  hashedFilename
} from "./utils";

export interface UploadPlanItem {
  file: TFile;
  localRelPath: string;   // e.g. "sub/My pic.png"
  remoteRelPath: string;  // e.g. "sub/<md5>_MD5.png"
  publicUrl: string;      // final https URL
  _md5: string;           // internal
  _size: number;          // internal
}

export interface UploadSettings {
  ftpHost: string;
  ftpUser: string;
  ftpRemotePath: string; // RELATIVE to login dir, e.g. "Obsidian-Notes/Images"
  baseUrl: string;       // e.g. "https://beens.ca/peter/Obsidian-Notes/Images"
  localFolder: string;   // e.g. "Images"
  preserveSubfolders?: boolean; // keep Images/sub/... structure (default true)
}

/** Build plan: compute MD5 for each image and name it <md5>_MD5.<ext>. */
export async function buildPlan(app: App, settings: UploadSettings): Promise<UploadPlanItem[]> {
  const IMG_EXT = new Set(["png","jpg","jpeg","gif","svg","webp","avif","bmp"]);
  const folder = settings.localFolder.replace(/^[\\/]+|[\\/]+$/g, "");
  const files = app.vault.getFiles()
    .filter(f => f.path === folder || f.path.startsWith(folder + "/"))
    .filter(f => IMG_EXT.has(f.extension.toLowerCase()));

  const baseUrl = ensureNoTrailingSlash(settings.baseUrl);
  const items: UploadPlanItem[] = [];

  for (const f of files) {
    const rel = f.path === folder ? f.name : f.path.slice(folder.length + 1);
    const data = Buffer.from(await app.vault.readBinary(f));
    const md5 = md5OfBuffer(data);
    const targetName = hashedFilename(md5, f.name);
    const dir = (settings.preserveSubfolders ?? true) ? rel.split("/").slice(0, -1).join("/") : "";
    const remoteRel = dir ? `${dir}/${targetName}`.replace(/^\/+/, "") : targetName;

    items.push({
      file: f,
      localRelPath: rel,
      remoteRelPath: remoteRel,
      publicUrl: `${baseUrl}/${encodeURI(remoteRel)}`,
      _md5: md5,
      _size: data.byteLength
    });
  }
  return items;
}

/** Helpers for navigation and checks */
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

/** DRY RUN report writer (unchanged interface, but it now reflects hashed names) */
export async function dryRunWriteReport(
  app: App,
  plan: UploadPlanItem[],
  settings: UploadSettings,
  password?: string
) {
  const lines: string[] = [
    `DRY RUN REPORT`,
    `Date: ${new Date().toISOString()}`,
    `Local folder: ${settings.localFolder}`,
    `Remote base path (relative to login): ${settings.ftpRemotePath}`,
    `Public base URL: ${settings.baseUrl}`,
    password ? `Server check: ENABLED (status = NEW|EXISTS)` : `Server check: DISABLED (status = UNKNOWN)`,
    ``,
    `Format:`,
    `LOCAL -> REMOTE -> URL -> STATUS`,
    `----------------------------------------`
  ];

  if (!password) {
    for (const it of plan) {
      lines.push(`${settings.localFolder}/${it.localRelPath} -> ${it.remoteRelPath} -> ${it.publicUrl} -> UNKNOWN`);
    }
    await app.vault.adapter.write(".obsidian/plugins/obsidian-image-uploader-ftp/DRYRUN.txt", lines.join("\n")+"\n");
    return;
  }

  // With server existence check
  const client = new ftp.Client();
  await client.access({
    host: settings.ftpHost,
    user: settings.ftpUser,
    password,
    port: 21,
    secure: true,
    secureOptions: { rejectUnauthorized: false }
  });
  try {
    lines.push(`Initial PWD: ${await pwd(client)}`);
    await cdToBase(client, settings.ftpRemotePath);
    lines.push(`Base PWD after cd: ${await pwd(client)}`, "");

    for (const it of plan) {
      const exists = await remoteExists(client, it.remoteRelPath);
      lines.push(`${settings.localFolder}/${it.localRelPath} -> ${it.remoteRelPath} -> ${it.publicUrl} -> ${exists ? "EXISTS" : "NEW"}`);
    }
  } finally {
    client.close();
  }
  await app.vault.adapter.write(".obsidian/plugins/obsidian-image-uploader-ftp/DRYRUN.txt", lines.join("\n")+"\n");
}

/** Upload: skip if the hash-named file already exists; otherwise upload once. */
export async function uploadFTPS(app: App, plan: UploadPlanItem[], settings: UploadSettings, password: string) {
  const client = new ftp.Client();
  const logs: string[] = [];
  const writeLog = async () =>
    app.vault.adapter.write(".obsidian/plugins/obsidian-image-uploader-ftp/ftp.log", logs.join("\n")+"\n");
  client.ftp.verbose = true;
  client.ftp.log = (msg: string) => logs.push(`[FTP] ${msg}`);

  logs.push(`[${new Date().toISOString()}] Connecting to ${settings.ftpHost} as ${settings.ftpUser} ...`);
  await client.access({
    host: settings.ftpHost,
    user: settings.ftpUser,
    password,
    port: 21,
    secure: true,
    secureOptions: { rejectUnauthorized: false }
  });

  try {
    logs.push(`Initial PWD: ${await pwd(client)}`);
    await cdToBase(client, settings.ftpRemotePath);
    logs.push(`Base PWD after cd: ${await pwd(client)}`);

    let uploaded = 0;
    let skipped = 0;

    for (const it of plan) {
      // ensure subdir exists only if you want auto-create; if not, assume present:
      const subdir = it.remoteRelPath.split("/").slice(0, -1).join("/");
      if (subdir) { try { await client.cd(subdir); await client.cd(".."); } catch { /* assume precreated as per your choice */ } }

      const exists = await remoteExists(client, it.remoteRelPath);
      if (exists) {
        skipped++;
        continue;
      }
      const data = await app.vault.readBinary(it.file);
      const stream = Readable.from(Buffer.from(data));
      logs.push(`uploadFrom -> "${it.remoteRelPath}" (${data.byteLength} bytes)`);
      await client.uploadFrom(stream, it.remoteRelPath);
      uploaded++;
    }

    logs.push(`Uploaded ${uploaded} file(s); skipped ${skipped} (already present).`);
    await writeLog();
    return { uploaded, skipped };
  } catch (e: any) {
    logs.push(`ERROR: ${e?.message ?? e}`);
    await writeLog();
    throw e;
  } finally {
    client.close();
  }
}
