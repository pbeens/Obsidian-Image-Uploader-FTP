export type Protocol = "sftp" | "ftps";

export interface PluginSettings {
  protocol: Protocol;                 // "sftp" preferred
  host: string;                       // ftp.beens.ca
  port: number;                       // 22 for sftp, 21 for ftps
  username: string;                   // pbeens@beens.ca
  password?: string;                  // or use key+passphrase
  privateKey?: string;                // PEM text
  passphrase?: string;

  localFolder: string;                // "Images"
  remoteBasePath: string;             // "/public_html/peter/Obsidian-Notes/Images"
  publicBaseUrl: string;              // "https://beens.ca/peter/Obsidian-Notes/Images"

  normalizeLowercase: boolean;        // filenames → lowercase
  preserveSubfolders: boolean;        // mirror subfolders under /Images
  overwriteStrategy: "skip-if-same-hash" | "always-overwrite";
  dryRun: boolean;
}

export const DEFAULTS: PluginSettings = {
  protocol: "sftp",
  host: "ftp.beens.ca",
  port: 22,
  username: "",
  localFolder: "Images",
  remoteBasePath: "/public_html/peter/Obsidian-Notes/Images",
  publicBaseUrl: "https://beens.ca/peter/Obsidian-Notes/Images",
  normalizeLowercase: true,
  preserveSubfolders: true,
  overwriteStrategy: "always-overwrite",   // simplest MVP
  dryRun: false
};
