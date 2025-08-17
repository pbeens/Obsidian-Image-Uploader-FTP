// src/settings.tsx
import { App, PluginSettingTab, Setting } from "obsidian";
import type ImageUploaderPlugin from "./main";

export interface ImageUploaderSettings {
  ftpHost: string;
  ftpUser: string;
  /** Optional: if blank, you'll be prompted at runtime. WARNING: stored unencrypted in data.json. */
  ftpPassword?: string;
  ftpRemotePath: string; // relative to login dir, no leading slash
  baseUrl: string;       // public base URL (no trailing slash)
  localFolder: string;   // typically "Images"
}

export const DEFAULT_SETTINGS: ImageUploaderSettings = {
  ftpHost: "",
  ftpUser: "",
  ftpPassword: "", // blank by default -> prompt at runtime
  ftpRemotePath: "Obsidian-Notes/Images",
  baseUrl: "https://example.com/Obsidian-Notes/Images",
  localFolder: "Images",
};

export class ImageUploaderSettingTab extends PluginSettingTab {
  plugin: ImageUploaderPlugin;

  constructor(app: App, plugin: ImageUploaderPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Obsidian Image Uploader (FTP) — Settings" });

    new Setting(containerEl)
      .setName("FTP host")
      .setDesc("e.g., ftp.beens.ca")
      .addText((t) =>
        t.setPlaceholder("ftp.example.com")
          .setValue(this.plugin.settings.ftpHost || "")
          .onChange(async (v) => {
            this.plugin.settings.ftpHost = v.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("FTP username")
      .addText((t) =>
        t.setPlaceholder("user@example.com")
          .setValue(this.plugin.settings.ftpUser || "")
          .onChange(async (v) => {
            this.plugin.settings.ftpUser = v.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("FTP password (optional)")
      .setDesc("If left blank, you’ll be prompted each time. WARNING: stored in plaintext in .obsidian/plugins/.../data.json.")
      .addText((t) => {
        t.inputEl.type = "password";
        t.setPlaceholder("(leave blank to be prompted)")
          .setValue(this.plugin.settings.ftpPassword || "")
          .onChange(async (v) => {
            this.plugin.settings.ftpPassword = v; // keep as-is; empty means prompt later
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Remote base path")
      .setDesc("Relative to FTP login folder (no leading slash), e.g., Obsidian-Notes/Images")
      .addText((t) =>
        t.setPlaceholder("Obsidian-Notes/Images")
          .setValue(this.plugin.settings.ftpRemotePath || "")
          .onChange(async (v) => {
            this.plugin.settings.ftpRemotePath = v.replace(/^\/+/, "").trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Public base URL")
      .setDesc("Used to build final image URLs. No trailing slash.")
      .addText((t) =>
        t.setPlaceholder("https://example.com/Obsidian-Notes/Images")
          .setValue(this.plugin.settings.baseUrl || "")
          .onChange(async (v) => {
            this.plugin.settings.baseUrl = v.replace(/\/+$/, "");
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Local images folder")
      .setDesc("Folder in your vault to scan for images.")
      .addText((t) =>
        t.setPlaceholder("Images")
          .setValue(this.plugin.settings.localFolder || "Images")
          .onChange(async (v) => {
            this.plugin.settings.localFolder = v.replace(/^\/+|\/+$/g, "");
            await this.plugin.saveSettings();
          }),
      );
  }
}
