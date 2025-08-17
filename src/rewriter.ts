// src/rewriter.ts
import type { App, TFile } from "obsidian";

/** Entry from the plan -> used to map local refs to final public URLs */
export interface RewriteMapEntry {
  localKey: string; // e.g., "Images/sub/My pic.png"
  url: string;      // e.g., "https://.../sub/my-pic.png"
}

function normKey(s: string): string {
  return s.replace(/\\/g, "/")
          .replace(/^\.\//, "")
          .replace(/^\/+/, "")
          .trim();
}

function basename(p: string): string {
  const n = p.replace(/\\/g, "/");
  const i = n.lastIndexOf("/");
  return i >= 0 ? n.slice(i + 1) : n;
}

async function writeLog(app: App, lines: string[]) {
  const path = ".obsidian/plugins/obsidian-image-uploader-ftp/rewrite.log";
  await app.vault.adapter.write(path, lines.join("\n") + "\n");
}

/** Rewrite links in all Markdown files. Returns counts and writes rewrite.log */
export async function rewriteLinks(app: App, mapEntries: RewriteMapEntry[]): Promise<{notesScanned: number; notesUpdated: number;}> {
  // Build lookup tables
  const keyToUrl = new Map<string, string>();
  const nameToUrl = new Map<string, string>(); // for bare wikilinks like ![[file.png]]
  for (const e of mapEntries) {
    const k = normKey(e.localKey);                 // "Images/rel/path.png"
    keyToUrl.set(k, e.url);
    keyToUrl.set(normKey("/" + e.localKey), e.url); // allow a leading slash variant
    nameToUrl.set(basename(k), e.url);              // bare filename -> url
  }

  const files = app.vault.getMarkdownFiles();
  let notesScanned = 0;
  let notesUpdated = 0;

  const log: string[] = [];
  log.push(
    "REWRITE LOG",
    `Date: ${new Date().toISOString()}`,
    `Files scanned: ${files.length}`,
    "",
    "Per-note changes:"
  );

  // Regexes
  const mdImg = /!\[([^\]]*)\]\(([^)]+)\)/g; // ![alt](target [title]?)
  const wikiImg = /!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g; // ![[target|optional]]
  const htmlImg = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^"'\s>]+))[^>]*>/gi;

  for (const f of files) {
    notesScanned++;
    const original = await app.vault.read(f);
    let text = original;
    const noteChanges: string[] = [];

    // 1) Markdown image links
    text = text.replace(mdImg, (m, alt: string, inner: string) => {
      let raw = inner.trim();
      // extract just the path (first token, stripping wrapping quotes/<...>)
      const mToken = raw.match(/^\s*(<[^>]+>|"[^"]+"|'[^']+'|[^ \t]+)(.*)$/);
      if (!mToken) return m;
      let token = mToken[1].trim();
      const rest = mToken[2] ?? "";
      if ((token.startsWith("<") && token.endsWith(">")) ||
          (token.startsWith('"') && token.endsWith('"')) ||
          (token.startsWith("'") && token.endsWith("'"))) {
        token = token.slice(1, -1);
      }
      const key = normKey(token);
      let url = keyToUrl.get(key);
      if (!url) {
        // try bare filename
        url = nameToUrl.get(basename(key));
      }
      if (!url) return m; // not ours

      noteChanges.push(`MD: ${token} -> ${url}`);
      return `![${alt ?? ""}](${url}${rest})`;
    });

    // 2) Obsidian image wikilinks
    text = text.replace(wikiImg, (m, target: string) => {
      const t = normKey(target);
      let url = keyToUrl.get(t) || nameToUrl.get(basename(t));
      if (!url) return m; // not ours
      noteChanges.push(`WIKI: ${target} -> ${url}`);
      return `![](${url})`;
    });

    // 3) HTML <img src="...">
    text = text.replace(htmlImg, (m, g1, g2, g3) => {
      const src = (g1 || g2 || g3 || "").trim();
      if (!src) return m;
      const key = normKey(src);
      const url = keyToUrl.get(key) || nameToUrl.get(basename(key));
      if (!url) return m;

      // Replace only the src attribute value
      const replaced = m.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^"'\s>]+)/i, `src="${url}"`);
      noteChanges.push(`HTML: ${src} -> ${url}`);
      return replaced;
    });

    if (text !== original) {
      await app.vault.modify(f, text);
      notesUpdated++;
      log.push(`- ${f.path}`);
      for (const c of noteChanges) log.push(`    ${c}`);
    }
  }

  log.push("", `Summary: scanned=${notesScanned}, updated=${notesUpdated}`);
  await writeLog(app, log);
  return { notesScanned, notesUpdated };
}
