// src/main.ts
import { App, Plugin, Notice, Modal, Setting as UISetting } from "obsidian";
import {
  ImageUploaderSettingTab,
  DEFAULT_SETTINGS,
  ImageUploaderSettings,
} from "./settings";
import { buildPlan, uploadFTPS, dryRunWriteReport } from "./uploader";
import { rewriteLinks } from "./rewriter";
import { verifyAndArchiveLocalImages } from "./cleanup";

/** Fill this when you have the repo URL */
const REPO_URL = ""; // e.g., "https://github.com/pbeens/obsidian-image-uploader-ftp"

/** Quick sanity checks for required settings */
function validateSettings(s: ImageUploaderSettings): string | null {
  if (!s.ftpHost?.trim()) return "FTP host is empty.";
  if (!s.ftpUser?.trim()) return "FTP username is empty.";
  if (!s.ftpRemotePath?.trim()) return "Remote base path is empty.";
  if (!s.baseUrl?.trim()) return "Public base URL is empty.";
  if (!s.localFolder?.trim()) return "Local folder is empty.";
  return null;
}

/** Simple password prompt (not persisted) */
class PasswordPromptModal extends Modal {
  private onSubmit: (pwd: string) => void;
  private value = "";
  private heading = "FTP Password";
  private ctaText = "Continue";

  constructor(app: App, onSubmit: (pwd: string) => void, heading?: string, ctaText?: string) {
    super(app);
    this.onSubmit = onSubmit;
    if (heading) this.heading = heading;
    if (ctaText) this.ctaText = ctaText;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.heading });

    new UISetting(contentEl)
      .setName("Password")
      .addText((t) => {
        t.inputEl.type = "password";
        t.onChange((v) => (this.value = v));
        t.inputEl.focus();
      });

    new UISetting(contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) =>
        b.setCta().setButtonText(this.ctaText).onClick(() => {
          const v = this.value ?? "";
          this.close();
          this.onSubmit(v);
        }),
      );
  }
  onClose() { this.contentEl.empty(); }
}

/** About dialog */
class AboutModal extends Modal {
  private plugin: ImageUploaderPlugin;
  constructor(app: App, plugin: ImageUploaderPlugin) {
    super(app);
    this.plugin = plugin;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();

    const title = contentEl.createEl("h2", { text: "Obsidian Image Uploader (FTP) — About" });
    title.style.marginBottom = "0.5rem";

    const meta = contentEl.createDiv();
    const year = new Date().getFullYear();
    const version = this.plugin.manifest?.version ?? "0.0.0";
    meta.createEl("div", { text: `Version: ${version}` });
    meta.createEl("div", { text: `Author: Peter Beens` });
    meta.createEl("div", { text: `© ${year} Peter Beens — MIT License` });

    const desc = contentEl.createEl("p", {
      text:
        "Uploads images from your vault’s Images/ folder to your FTP host using hash-based names, " +
        "then rewrites your notes to reference the hosted URLs. Includes a verified archive command " +
        "to move local copies to Images/_uploaded after confirming remote presence.",
    });

    if (REPO_URL) {
      const linkRow = contentEl.createDiv();
      linkRow.createEl("a", { text: "GitHub Repository", href: REPO_URL });
    }

    const docs = contentEl.createEl("p", {
      text:
        "Tip: run a Dry Run first to review planned filenames and URLs. After a successful upload " +
        "and rewrite, use Verify & Archive to safely move local copies into Images/_uploaded.",
    });

    new UISetting(contentEl)
      .addButton((b) => b.setButtonText("Close").onClick(() => this.close()));
  }
  onClose() {
    this.contentEl.empty();
  }
}

export default class ImageUploaderPlugin extends Plugin {
  settings: ImageUploaderSettings;

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new ImageUploaderSettingTab(this.app, this));

    // About (replaces the old "Hello" command)
    this.addCommand({
      id: "images-about",
      name: "About: Obsidian Image Uploader (FTP)",
      callback: () => new AboutModal(this.app, this).open(),
    });

    // Dry run: write DRYRUN.txt (hash-based names), optional server existence check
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

        // Ask if you want server existence checks (optional password)
        let password: string | undefined = undefined;
        await new Promise<void>((resolve) => {
          new (class AskPwd extends Modal {
            pwd = "";
            constructor(app: App) { super(app); }
            onOpen() {
              const { contentEl } = this;
              contentEl.empty();
              contentEl.createEl("h2", { text: "Dry run: check server for existing files?" });
              new UISetting(contentEl)
                .setName("Enter FTP password to check server (optional)")
                .setDesc("Leave blank to skip server check; STATUS will be UNKNOWN.")
                .addText(t => { t.inputEl.type = "password"; t.onChange(v => this.pwd = v); });

              new UISetting(contentEl)
                .addButton(b => b.setButtonText("Skip check").onClick(() => { this.close(); resolve(); }))
                .addButton(b => b.setCta().setButtonText("Check server").onClick(() => {
                  password = this.pwd || undefined;
                  this.close();
                  resolve();
                }));
            }
            onClose() { this.contentEl.empty(); }
          })(this.app).open();
        });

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
          password
        );

        new Notice(`Dry run complete: wrote DRYRUN.txt (${plan.length} images).`);
      },
    });

    // Upload (hash-based) & rewrite: prompts for password, with phase feedback
    this.addCommand({
      id: "images-upload-and-rewrite",
      name: "Images: Upload & rewrite links",
      callback: async () => {
        try {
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

          if (plan.length === 0) { new Notice("No images found in your /Images folder."); return; }

          const password = await new Promise<string>((resolve) => {
            new PasswordPromptModal(this.app, resolve).open();
          });
          if (!password) { new Notice("Upload cancelled (no password)."); return; }

          new Notice(`Uploading ${plan.length} image(s) to ${this.settings.ftpRemotePath}…`);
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
            // local reference -> final hashed URL
            localKey: `${(this.settings.localFolder || "Images").replace(/^[\\/]+|[\\/]+$/g, "")}/${p.localRelPath}`,
            url: p.publicUrl,
          }));
          const rw = await rewriteLinks(this.app, linkMap);

          new Notice(`Done: uploaded ${up.uploaded} (skipped ${up.skipped}); updated ${rw.notesUpdated} note(s).`);
        } catch (e: any) {
          console.error(e);
          new Notice(`Upload failed: ${e?.message ?? e}`);
        }
      },
    });

    // Verify & Archive: only move local images that are confirmed present on the server
    this.addCommand({
      id: "images-verify-and-archive",
      name: "Images: Verify & archive local copies to Images/_uploaded",
      callback: async () => {
        const err = validateSettings(this.settings);
        if (err) { new Notice(`Cannot run: ${err}`); return; }

        const password = await new Promise<string>((resolve) => {
          new PasswordPromptModal(
            this.app,
            resolve,
            "FTP Password (for verification)",
            "Verify & Archive"
          ).open();
        });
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
