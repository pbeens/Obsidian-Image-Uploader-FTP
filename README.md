# Obsidian Image Uploader FTP

This plugin provides a simple way to publish images from your Obsidian vault to a web-accessible FTP location. Any image placed inside the vault’s configured `Images` folder can be uploaded on command to a configured FTP server. Once uploaded, the plugin automatically updates all links inside your notes so they point to the hosted versions under your chosen subdomain (for example, `https://assets.example.com/<vault-name>/Images/...`).

## Features

-   Upload images directly from your vault’s `Images` folder to an FTP server.
-   Automatically replace local Markdown links with hosted URLs.
-   Archive uploaded images into a local `_uploaded` subfolder to keep your vault tidy.
-   Supports prompting for a password at runtime if none is saved in settings.
-   Configurable image folder path.

## Installation

There are two ways to install the plugin:

### Download a release (easiest)

-   Go to the [`releases/`](./releases) folder in this repository.
-   Open the folder for the latest version (e.g., `v1.0.0`).
-   Download `plugin.zip` and extract it.
-   Inside Obsidian, place the extracted folder (which already contains `manifest.json` and `main.js`) into your vault’s `.obsidian/plugins/` directory.
-   Restart Obsidian and enable the plugin in **Settings → Community plugins**.

### Build from source

1. Clone this repository to your machine.
2. Run `npm install` to install dependencies.
3. Run `npm run build` to produce the compiled `main.js`.
4. Create a new folder named `obsidian-image-uploader-ftp` in your vault's `.obsidian/plugins` directory.
5. Copy the `main.js`, `manifest.json`, and `styles.css` files into the new folder.
6. Restart Obsidian and enable the plugin.

## Configuration

In Obsidian, go to **Settings → Image Uploader FTP** and configure:

-   **Host**: FTP server hostname.
-   **Username**: FTP account name.
-   **Password**: (Optional) Saved in plain text. If left blank, the plugin will prompt for a password at upload time.
-   **Remote base path**: Path (**relative to** your FTP account’s home directory) where images will be stored.
-   **Subdomain**: Base URL used to rewrite links (e.g., `https://assets.example.com`).
-   **Image Folder Path**: The path to the folder containing your images, relative to the vault root (default: `Images`).

⚠️ **Security note**: Passwords are stored **unencrypted** in the plugin settings. If this is a concern, leave the password field blank and you will be prompted at upload time instead.

## Commands

-   **Images: Upload & rewrite links** – Uploads all images in the configured image folder and rewrites note references to point to the hosted versions. Creates a `rewrite.log` file with details of all rewritten links.
-   **Images: Dry run (plan uploads)** – Lists what would be uploaded and rewritten, without making any changes. Creates a `dryrun.log` file summarizing the planned actions. The `_uploaded` subfolder is ignored.
-   **Images: Verify & archive local copies to \_uploaded** – Verifies successful uploads, then moves images into an `_uploaded` subfolder within your configured image folder (preserving structure). No log file is created.
-   **About: Obsidian Image Uploader (FTP)** – Displays plugin information, including version, license, and repository link.

## Typical Usage

How often you use the plugin depends on your workflow. If you only insert a few images occasionally, you may choose to run the commands infrequently. If you collect many images, you may prefer to schedule uploads weekly or monthly, or whenever you notice storage quotas (e.g., with Obsidian Sync) becoming an issue.

A typical sequence is:

1. **Dry Run** – Run **Images: Dry run (plan uploads)** to preview which files would be uploaded. Review `dryrun.log`.
2. **Upload & Rewrite** – Run **Images: Upload & rewrite links** to publish the images and update your notes. Review the `rewrite.log`.
3. **Archive** – Run **Images: Verify & archive local copies to \_uploaded** to move verified files into the `_uploaded` subfolder.

### Archive Notes

The `_uploaded` folder acts as a backup. You may:

-   Exclude it from sync services (like Obsidian Sync) to conserve quota.
-   Periodically clean it out or move the files elsewhere once confident uploads are successful.

## Source Files Overview

The `/src` folder contains the plugin’s core logic, organized into focused modules:

-   **main.ts** – Entry point; registers commands, settings, and integrates with Obsidian.
-   **settings.tsx** – Defines the settings tab UI for configuring host, path, subdomain, etc.
-   **uploader.ts** – Handles FTP connections, uploads images, and returns results.
-   **rewriter.ts** – Updates Markdown files, rewriting local image links to hosted URLs.
-   **cleanup.ts** – Manages the archiving process, verifying uploads and moving images into `_uploaded`.
-   **utils.ts** – Shared helper functions (string/path normalization, hashing, logging, etc.).

## Securing the Online Images Folder

When you upload images via FTP, they are served publicly over HTTP/HTTPS. That means if someone were to browse directly to your `Images/` folder on your web server, they might see a raw file listing of all the images.

To help prevent that, the repository includes a simple `index.htm` file. Its only purpose is to display a generic "Nothing to see here, move along" message if someone stumbles across the folder in their browser.

### How to use it

-   Upload the provided `index.htm` into the same folder on your server where your images are stored.
-   This ensures that instead of exposing a list of image files, the server will show the placeholder page.

⚠️ Note: This does **not** provide real security—your images are still public if someone has the direct link. Keep private or sensitive images out of your configured `Images` folder if you don’t want them uploaded and shared online.

## Compatibility

-   Requires Obsidian v1.5.0 or newer.
-   Tested on Windows only so far. Please let me know if it works on other platforms.

## Versioning

-   Current release: **1.0.0**
-   See [`versions.json`](./versions.json) for Obsidian version requirements.

## License

MIT License\\
Copyright © 2025 Peter Beens

## Repository

Source code and releases:
[https://github.com/pbeens/Obsidian-Image-Uploader-FTP](https://github.com/pbeens/Obsidian-Image-Uploader-FTP)
