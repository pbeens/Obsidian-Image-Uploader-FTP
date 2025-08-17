// Minimal esbuild config — no extra plugins/deps
import esbuild from "esbuild";

const watch = process.argv.includes("--watch");

await esbuild.build({
  entryPoints: ["src/main.ts"],
  outfile: "main.js",
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
  sourcemap: false,
  minify: false,
  logLevel: "info",
  watch
});
