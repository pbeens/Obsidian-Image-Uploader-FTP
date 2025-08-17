// src/settings.tsx
import { App, PluginSettingTab, Setting } from "obsidian";
import type MyPlugin from "./main";

export interface ImageUploaderSettings {
  ftpHost: string;
  ftpUser: string;
  ftpRemotePath: string; // e.g. /public_html/xxxxxxImages
  baseUrl: string;       // e.g. https://xxxxxxx.ca/Images
  localFolder: string;   // e.g. Images
}

export const DEFAULT_SETTINGS: ImageUploaderSettings = {
  ftpHost: "",
  ftpUser: "",
  ftpRemotePath: "",
  baseUrl: "",
  localFolder: "Images", 
};

export class ImageUploaderSettingTab extends PluginSettingTab {
  plugin: MyPlugin;
  constructor(app: App, plugin: MyPlugin) { super(app, plugin); this.plugin = plugin; }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Obsidian Image Uploader (FTP/FTPS)" });

    new Setting(containerEl).setName("FTP host")
      .addText(t => t.setValue(this.plugin.settings.ftpHost)
        .onChange(async v => { this.plugin.settings.ftpHost = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl).setName("FTP username")
      .addText(t => t.setValue(this.plugin.settings.ftpUser)
        .onChange(async v => { this.plugin.settings.ftpUser = v; await this.plugin.saveSettings(); }));

    // Password intentionally NOT stored. We'll prompt at upload time.

    new Setting(containerEl).setName("Remote base path")
      .setDesc("Relative to FTP login folder (no leading slash), e.g., Obsidian-Notes/Images")
      .addText(t => t.setValue(this.plugin.settings.ftpRemotePath)
        .onChange(async v => { this.plugin.settings.ftpRemotePath = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl).setName("Public base URL")
      .setDesc("e.g., https://beens.ca/peter/Obsidian-Notes/Images")
      .addText(t => t.setValue(this.plugin.settings.baseUrl)
        .onChange(async v => { this.plugin.settings.baseUrl = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl).setName("Local Images folder (vault root)")
      .addText(t => t.setValue(this.plugin.settings.localFolder)
        .onChange(async v => { this.plugin.settings.localFolder = v || "Images"; await this.plugin.saveSettings(); }));
  }
}
