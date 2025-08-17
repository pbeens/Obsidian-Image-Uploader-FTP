// src/rewriter.ts
import type { App, TFile } from "obsidian";

/**
 * A single mapping from a local image path to its final remote URL.
 * - localKey: relative path under Images/, e.g. "Images/foo/bar.png"
 * - url: final public URL, e.g. "https://example.com/foo/<md5>_MD5.png"
 */
export interface LinkMapEntry {
  localKey: string;
  url: string;
}

export interface RewriteResult {
  notesUpdated: number;
  totalReplacements: number;
  logPath: string;
}

/**
 * Rewrite links across all notes:
 * - Markdown images: ![alt](path)
 * - Obsidian wikilinks (images): ![[file.png]] and ![[file.png|alt]]
 * - HTML img tags: <img src="path" ...>
 *
 * We match both by (a) exact/relative path under Images/ (localKey)
 * and (b) by basename (filename) to catch bare references.
 *
 * A rewrite.log is written under:
 *   .obsidian/plugins/obsidian-image-uploader-ftp/rewrite.log
 */
export async function rewriteLinks(app: App, linkMap: LinkMapEntry[]): Promise<RewriteResult> {
  if (!linkMap.length) {
    return { notesUpdated: 0, totalReplacements: 0, logPath: "" };
  }

  // Normalize map: forward slashes, dedupe by localKey
  const norm = (s: string) => s.replace(/\\/g, "/");
  const normalized: LinkMapEntry[] = [];
  const seen = new Set<string>();
  for (const m of linkMap) {
    const key = norm(m.localKey);
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({ localKey: key, url: m.url });
  }

  // Build quick lookups
  const byPath = new Map<string, string>(); // localKey -> url
  const byBase = new Map<string, string[]>(); // basename -> [url candidates]
  for (const m of normalized) {
    byPath.set(m.localKey, m.url);
    const base = basename(m.localKey);
    const list = byBase.get(base) ?? [];
    list.push(m.url);
    byBase.set(base, list);
  }

  // Gather all markdown files
  const notes = app.vault.getMarkdownFiles();
  const changes: string[] = [];
  let notesUpdated = 0;
  let totalReplacements = 0;

  for (const note of notes) {
    const before = await app.vault.read(note);
    let content = before;

    const rep1 = replaceMarkdownImages(content, byPath, byBase);
    content = rep1.text;

    const rep2 = replaceWikilinkImages(content, byPath, byBase);
    content = rep2.text;

    const rep3 = replaceHtmlImg(content, byPath, byBase);
    content = rep3.text;

    const replacedCount = rep1.count + rep2.count + rep3.count;
    if (replacedCount > 0) {
      await app.vault.modify(note, content);
      notesUpdated++;
      totalReplacements += replacedCount;

      changes.push(`- ${note.path}: ${replacedCount} replacement(s)`);
      if (rep1.count) changes.push(`  * markdown images: ${rep1.count}`);
      if (rep2.count) changes.push(`  * wikilink images: ${rep2.count}`);
      if (rep3.count) changes.push(`  * html <img>: ${rep3.count}`);
    }
  }

  const logPath = ".obsidian/plugins/obsidian-image-uploader-ftp/rewrite.log";
  const header = [
    `REWRITE LOG`,
    `Date: ${new Date().toISOString()}`,
    ``,
    `Mappings (${normalized.length}):`,
    ...normalized.map(m => `  ${m.localKey} -> ${m.url}`),
    ``,
    `Changes:`,
    ... (changes.length ? changes : ["  (no changes)"]),
    ``,
    `Summary: updated ${notesUpdated} note(s), ${totalReplacements} total replacement(s).`,
    ``
  ].join("\n");
  await app.vault.adapter.write(logPath, header);

  return { notesUpdated, totalReplacements, logPath };
}

/* ---------------- helpers ---------------- */

function basename(p: string): string {
  const n = p.replace(/\\/g, "/");
  const i = n.lastIndexOf("/");
  return i >= 0 ? n.slice(i + 1) : n;
}

function ensureHttpsUrl(u: string): string {
  // very light guard; leave as-is if already http(s)
  if (/^https?:\/\//i.test(u)) return u;
  return u;
}

function matchByPathOrBase(link: string, byPath: Map<string, string>, byBase: Map<string, string[]>): string | null {
  const normLink = link.replace(/\\/g, "/");

  // Exact/relative path match (endsWith localKey)
  for (const [localKey, url] of byPath.entries()) {
    if (normLink === localKey || normLink.endsWith("/" + localKey)) {
      return ensureHttpsUrl(url);
    }
  }

  // Basename match
  const base = basename(normLink);
  const cand = byBase.get(base);
  if (cand && cand.length > 0) {
    // If multiple candidates share the same basename, prefer the shortest URL (heuristic)
    return ensureHttpsUrl(cand.slice().sort((a, b) => a.length - b.length)[0]);
  }

  return null;
}

/** Replace Markdown image links: ![alt](path) */
function replaceMarkdownImages(
  text: string,
  byPath: Map<string, string>,
  byBase: Map<string, string[]>
): { text: string; count: number } {
  const rx = /!\[[^\]]*?\]\(([^)]+)\)/g;
  let count = 0;
  const out = text.replace(rx, (full, link) => {
    const url = matchByPathOrBase(link.trim(), byPath, byBase);
    if (!url) return full;
    count++;
    // Preserve alt text; swap only the target
    const alt = full.match(/^!\[([^\]]*?)\]\(/)?.[1] ?? "";
    return `![${alt}](${url})`;
  });
  return { text: out, count };
}

/** Replace Obsidian image wikilinks: ![[file.png]] or ![[file.png|alt]] */
function replaceWikilinkImages(
  text: string,
  byPath: Map<string, string>,
  byBase: Map<string, string[]>
): { text: string; count: number } {
  const rx = /!\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g; // capture target and optional display
  let count = 0;
  const out = text.replace(rx, (full, target /*, display*/ ) => {
    const link = String(target).trim();
    const url = matchByPathOrBase(link, byPath, byBase);
    if (!url) return full;
    count++;
    // Replace wikilink with standard Markdown image for portability
    return `![](${url})`;
  });
  return { text: out, count };
}

/** Replace HTML img tags: <img src="path"...> */
function replaceHtmlImg(
  text: string,
  byPath: Map<string, string>,
  byBase: Map<string, string[]>
): { text: string; count: number } {
  const rx = /<img\b[^>]*\bsrc=(["'])([^"']+)\1[^>]*>/gi;
  let count = 0;
  const out = text.replace(rx, (full, _q, src) => {
    const url = matchByPathOrBase(String(src).trim(), byPath, byBase);
    if (!url) return full;
    count++;
    // Replace only the src attribute’s value
    return full.replace(src, url);
  });
  return { text: out, count };
}
