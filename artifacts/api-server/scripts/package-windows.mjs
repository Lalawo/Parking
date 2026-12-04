import { cpSync, mkdirSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const apiRoot = resolve(scriptDir, "..");
const workspaceRoot = resolve(apiRoot, "../..");
const kind = process.argv[2];
const targets = {
  "local-core": {
    sourceDir: "local-core-standalone",
    entry: "local-core-standalone/server.mjs",
    appDir: "LocalCore",
    executable: "ParkOS-Local-Core.exe",
  },
  "anpr-connector": {
    sourceDir: "local-anpr-connector",
    entry: "local-anpr-connector/server.mjs",
    appDir: "ANPRConnector",
    executable: "ParkOS-ANPR-Connector.exe",
  },
};
const target = targets[kind];
if (!target) throw new Error("Use: node scripts/package-windows.mjs local-core|anpr-connector");

const outputDir = join(workspaceRoot, "generated-artifacts", "parking-software", "win-x64", target.appDir);
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });
const outputFile = join(outputDir, target.executable);
const pkgBin = join(apiRoot, "node_modules", "@yao-pkg", "pkg", "lib-es5", "bin.js");
const build = spawnSync(process.execPath, [
  pkgBin, target.entry, "--targets", "node24-win-x64", "--output", outputFile,
], { cwd: apiRoot, stdio: "inherit" });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const sourceDir = join(apiRoot, target.sourceDir);
const scriptsDir = join(sourceDir, "scripts");
cpSync(join(apiRoot, "WINDOWS-DEPLOYMENT-DESIGN.md"), join(outputDir, "WINDOWS-DEPLOYMENT-DESIGN.md"));
if (kind === "local-core") {
  cpSync(scriptsDir, join(outputDir, "scripts"), { recursive: true });
  cpSync(join(sourceDir, "README.md"), join(outputDir, "README.md"));
} else {
  cpSync(scriptsDir, join(outputDir, "scripts"), { recursive: true });
  cpSync(join(sourceDir, "README.md"), join(outputDir, "README.md"));
  cpSync(join(sourceDir, "ANPR-ENGINE-DESIGN.md"), join(outputDir, "ANPR-ENGINE-DESIGN.md"));
  cpSync(join(sourceDir, "engine"), join(outputDir, "engine"), { recursive: true });
}
console.log(`Windows executable package written to ${outputDir}`);
