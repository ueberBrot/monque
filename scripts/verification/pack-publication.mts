import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { stagePackages } from "./pack-release.mts";

// Changesets uses npm pack for Bun projects. npm leaves catalog: and workspace:
// references untouched, so pack resolved copies with the original release plan.
export const packPublication = async (root: string, plan: string, output: string) => {
  const directory = await mkdtemp(path.join(tmpdir(), "monque-publication-"));

  try {
    const packages = await readdir(path.join(root, "packages"), { withFileTypes: true });
    const names = packages.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

    await stagePackages(root, names, directory);
    await mkdir(path.join(directory, ".changeset"));
    await writeFile(path.join(directory, "package-lock.json"), "{}");
    await writeFile(
      path.join(directory, ".changeset/config.json"),
      JSON.stringify({ changelog: false, access: "public" }),
    );
    await writeFile(
      path.join(directory, "package.json"),
      JSON.stringify({ name: "monque-publication", private: true, workspaces: ["release/*"] }),
    );
    execFileSync(
      path.join(root, "node_modules/.bin/changeset"),
      ["pack", "--from-publish-plan", plan, "--out-dir", output],
      { cwd: directory, stdio: "inherit" },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

if (import.meta.main) {
  const root = process.cwd();
  const output = path.join(root, ".verification", "publication");

  await packPublication(root, path.join(root, ".verification", "publish-plan.json"), output);
}
