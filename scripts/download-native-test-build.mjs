import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const platform = process.argv[2];
if (!["android", "ios"].includes(platform))
  throw Error("Expected android or ios");
const manifest = JSON.parse(readFileSync(".maestro/builds.json", "utf8"));
const build = manifest[platform];
if (!/^[a-f0-9]{40}$/.test(build.commit)) throw Error("Missing source commit");
// Test changes may follow the binary commit; native/app source must still match it.
execFileSync("git", ["merge-base", "--is-ancestor", build.commit, "HEAD"]);
const changed = execFileSync(
  "git",
  [
    "diff",
    "--name-only",
    build.commit,
    "HEAD",
    "--",
    "src",
    "assets",
    "package.json",
    "package-lock.json",
    "app.json",
    "babel.config.js",
    "metro.config.js",
    "eas.json",
  ],
  { encoding: "utf8" },
);
if (changed.trim())
  throw Error(
    "The test binary is stale. Build this app revision before validation.",
  );
const url = new URL(build.url);
if (
  url.origin !== "https://expo.dev" ||
  !url.pathname.startsWith("/artifacts/eas/")
)
  throw Error("Expected an EAS artifact");
const response = await fetch(url);
if (!response.ok) throw Error(`Build download failed: ${response.status}`);
writeFileSync(
  platform === "android" ? "test-app.apk" : "test-app.tar.gz",
  Buffer.from(await response.arrayBuffer()),
);
console.log(`Testing ${platform} build ${build.id}, source ${build.commit}`);
