// src/main.ts
import { App, Plugin, Notice, Modal } from "obsidian";
import {
  ImageUploaderSettingTab,
  DEFAULT_SETTINGS,
  ImageUploaderSettings,
} from "./settings";
import { buildPlan, dryRunWriteReport, uploadFTPS } from "./uploader";
import { rewriteLinks } from "./rewriter";
import { verifyAndArchiveLocalImages } from "./cleanup";

/** Repo link for About dialog */
const REPO_URL = "https://github.com/pbeens/Obsidian-Image-Uploader-FTP";

/** Basic validation */
function validateSettings(s: ImageUploaderSettings): string | null {
  if (!s.ftpHost?.trim()) return "FTP host is empty.";
  if (!s.ftpUser?.trim()) return "FTP username is empty.";
  if (!s.ftpRemotePath?.trim()) return "Remote base path is empty.";
  if (!s.baseUrl?.trim()) return "Public base URL is empty.";
  if (!s.localFolder?.trim()) return "Local images folder is empty.";
  return null;
}

/** Minimal password prompt (used only when no stored password) */
class PasswordPromptModal extends Modal {
  private onSubmit: (pwd: string) => void;
  private value = "";
  private heading = "FTP Password";
  private cta = "Continue";

  constructor(app: App, onSubmit: (pwd: string) => void, heading?: string, cta?: string) {
    super(app);
    this.onSubmit = onSubmit;
    if (heading) this.heading = heading;
    if (cta) this.cta = cta;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.heading });

    const row = contentEl.createEl("div", { cls: "setting-item" });
    const name = row.createEl("div", { cls: "setting-item-name" });
    name.setText("Password");
    const control = row.createEl("div", { cls: "setting-item-control" });
    const input = control.createEl("input", { type: "password" });
    input.focus();
    input.addEventListener("input", () => (this.value = input.value));

    const btns = contentEl.createEl("div", { cls: "setting-item-control" });
    const cancel = btns.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    const ok = btns.createEl("button", { text: this.cta, cls: "mod-cta" });
    ok.addEventListener("click", () => {
      const v = this.value ?? "";
      this.close();
      this.onSubmit(v);
    });
  }

  onClose() { this.contentEl.empty(); }
}

/** Use stored password if present; otherwise prompt */
async function getPassword(app: App, settings: ImageUploaderSettings, heading: string, cta: string) {
  const stored = (settings.ftpPassword ?? "").trim();
  if (stored) return stored;
  return await new Promise<string>((resolve) => {
    new PasswordPromptModal(app, resolve, heading, cta).open();
  });
}

/** About dialog */
class AboutModal extends Modal {
  constructor(app: App) { super(app); }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();

    const version = (this.app as any)?.plugins?.plugins?.["obsidian-image-uploader-ftp"]?.manifest?.version
      ?? (this.app as any)?.plugins?.manifest?.version
      ?? "0.0.0";

    contentEl.createEl("h2", { text: "Obsidian Image Uploader (FTP) — About" });
    contentEl.createEl("div", { text: `Version: ${version}` });
    contentEl.createEl("div", { text: "Author: Peter Beens" });
    contentEl.createEl("div", { text: "License: MIT" });
    contentEl.createEl("a", { text: "GitHub Repository", href: REPO_URL });

    const p = contentEl.createEl("p");
    p.setText(
      "Uploads images from your Images/ folder to your FTP host using hash-based filenames, " +
      "then rewrites notes to use hosted URLs. A verify & archive command safely moves local copies to Images/_uploaded."
    );

    const close = contentEl.createEl("button", { text: "Close", cls: "mod-cta" });
    close.addEventListener("click", () => this.close());
  }
  onClose() { this.contentEl.empty(); }
}

export default class ImageUploaderPlugin extends Plugin {
  settings: ImageUploaderSettings;

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new ImageUploaderSettingTab(this.app, this));

    // About
    this.addCommand({
      id: "images-about",
      name: "About: Obsidian Image Uploader (FTP)",
      callback: () => new AboutModal(this.app).open(),
    });

    // Dry run: build plan and write dryrun.log; auto-uses stored password for server check
    this.addCommand({
      id: "images-dry-run",
      name: "Images: Dry run (plan uploads)",
      callback: async () => {
        const err = validateSettings(this.settings);
        if (err) { new Notice(`Cannot run: ${err}`); return; }

        new Notice("Scanning Images/ and building plan…");
        const plan = await buildPlan(this.app, {
          ftpHost: this.settings.ftpHost,
          ftpUser: this.settings.ftpUser,
          ftpRemotePath: this.settings.ftpRemotePath,
          baseUrl: this.settings.baseUrl,
          localFolder: this.settings.localFolder || "Images",
          preserveSubfolders: true,
        });

        // Use saved password if present; blank = skip server check
        const stored = (this.settings.ftpPassword ?? "").trim();
        const pwd = stored.length > 0 ? stored : undefined;

        await dryRunWriteReport(
          this.app,
          plan,
          {
            ftpHost: this.settings.ftpHost,
            ftpUser: this.settings.ftpUser,
            ftpRemotePath: this.settings.ftpRemotePath,
            baseUrl: this.settings.baseUrl,
            localFolder: this.settings.localFolder || "Images",
            preserveSubfolders: true,
          },
          pwd
        );

        new Notice(`Dry run complete: wrote dryrun.log (${plan.length} images).`);
      },
    });

    // Upload & rewrite: uses stored password if present; otherwise prompts
    this.addCommand({
      id: "images-upload-and-rewrite",
      name: "Images: Upload & rewrite links",
      callback: async () => {
        const err = validateSettings(this.settings);
        if (err) { new Notice(`Cannot run: ${err}`); return; }

        new Notice("Scanning Images/ and building plan…");
        const plan = await buildPlan(this.app, {
          ftpHost: this.settings.ftpHost,
          ftpUser: this.settings.ftpUser,
          ftpRemotePath: this.settings.ftpRemotePath,
          baseUrl: this.settings.baseUrl,
          localFolder: this.settings.localFolder || "Images",
          preserveSubfolders: true,
        });
        if (plan.length === 0) { new Notice("No images found in your Images/ folder."); return; }

        const password = await getPassword(this.app, this.settings, "FTP Password", "Upload");
        if (!password) { new Notice("Upload cancelled (no password)."); return; }

        new Notice(`Uploading ${plan.length} image(s)…`);
        const up = await uploadFTPS(
          this.app,
          plan,
          {
            ftpHost: this.settings.ftpHost,
            ftpUser: this.settings.ftpUser,
            ftpRemotePath: this.settings.ftpRemotePath,
            baseUrl: this.settings.baseUrl,
            localFolder: this.settings.localFolder || "Images",
            preserveSubfolders: true,
          },
          password
        );

        new Notice("Rewriting links across notes…");
        const linkMap = plan.map((p) => ({
          localKey: `${(this.settings.localFolder || "Images").replace(/^[\\/]+|[\\/]+$/g, "")}/${p.localRelPath}`,
          url: p.publicUrl,
        }));
        const rw = await rewriteLinks(this.app, linkMap);

        new Notice(`Done: uploaded ${up.uploaded} (skipped ${up.skipped}); updated ${rw.notesUpdated} note(s). See rewrite.log for details.`);
      },
    });

    // Verify & archive: uses stored password if present; otherwise prompts
    this.addCommand({
      id: "images-verify-and-archive",
      name: "Images: Verify & archive local copies to Images/_uploaded",
      callback: async () => {
        const err = validateSettings(this.settings);
        if (err) { new Notice(`Cannot run: ${err}`); return; }

        const password = await getPassword(this.app, this.settings, "FTP Password (for verification)", "Verify & Archive");
        if (!password) { new Notice("Archive cancelled (no password)."); return; }

        new Notice("Verifying remote files and archiving local copies…");
        const res = await verifyAndArchiveLocalImages(this.app, {
          ftpHost: this.settings.ftpHost,
          ftpUser: this.settings.ftpUser,
          ftpRemotePath: this.settings.ftpRemotePath,
          baseUrl: this.settings.baseUrl,
          localFolder: this.settings.localFolder || "Images",
          preserveSubfolders: true,
        }, password);

        new Notice(
          `Verify & archive complete: candidates=${res.candidates}, verified=${res.verified}, moved=${res.moved}, missing=${res.missing}. Archived to ${res.archiveRoot}.`
        );
      },
    });
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}
