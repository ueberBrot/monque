import { execFileSync } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const manifestFile = "package.json";

const readReleasePlan = async (root: string, directory: string) => {
  const planPath = path.join(directory, "release-plan.json");

  // Without this flag, Changesets rejects a release branch that has used all its changesets.
  execFileSync(
    "vp",
    ["exec", "changeset", "status", "--allow-no-changes", `--output=${planPath}`],
    { cwd: root, stdio: "pipe" },
  );

  const releases = z.array(z.object({ name: z.string(), newVersion: z.string() }));

  return existsSync(planPath)
    ? z.object({ releases }).parse(JSON.parse(await readFile(planPath, "utf-8")))
    : { releases: [] };
};

const readCatalogs = async (root: string) => {
  const catalog = z.record(z.string(), z.string());

  return z
    .object({
      workspaces: z.object({
        catalog,
        catalogs: z.record(z.string(), catalog),
      }),
    })
    .parse(JSON.parse(await readFile(path.join(root, manifestFile), "utf-8"))).workspaces;
};

export const listPackages = (root: string) =>
  globSync(`packages/*/${manifestFile}`, { cwd: root }).map((file) =>
    path.basename(path.dirname(file)),
  );

const readVersions = async (root: string) =>
  new Map(
    await Promise.all(
      listPackages(root).map(async (name) => {
        const manifest = z
          .object({ name: z.string(), version: z.string() })
          .parse(
            JSON.parse(await readFile(path.join(root, "packages", name, manifestFile), "utf-8")),
          );

        return [manifest.name, manifest.version] as const;
      }),
    ),
  );

const resolveRange = (
  name: string,
  range: string,
  workspace: Awaited<ReturnType<typeof readCatalogs>>,
  versions: Map<string, string>,
) => {
  if (range.startsWith("catalog:")) {
    const group = range.slice("catalog:".length);
    const resolved = (group ? workspace.catalogs?.[group] : workspace.catalog)?.[name];

    if (resolved === undefined) {
      throw new Error(`Missing ${name} in ${range}`);
    }

    return resolved;
  }

  if (!range.startsWith("workspace:")) {
    return range;
  }

  const version = versions.get(name);
  const prefix = range.slice("workspace:".length);

  if (version === undefined || !["*", "^", "~"].includes(prefix)) {
    throw new Error(`Unsupported workspace dependency ${name} at ${range}`);
  }

  return prefix === "*" ? version : prefix + version;
};

// Stage resolved manifests for both npm publication and isolated consumer tests.
export const stagePackages = async (
  root: string,
  names: string[],
  directory: string,
  releases: { name: string; newVersion: string }[] = [],
) => {
  const workspace = await readCatalogs(root);
  const versions = await readVersions(root);

  for (const release of releases) {
    versions.set(release.name, release.newVersion);
  }

  const stagePackage = async (name: string) => {
    const source = path.join(root, "packages", name);
    const stage = path.join(directory, "release", name);
    await mkdir(stage, { recursive: true });
    await cp(source, stage, {
      recursive: true,
      filter: (entry) => path.basename(entry) !== "node_modules",
    });

    const manifest = z
      .object({
        name: z.string(),
        version: z.string(),
        dependencies: z.record(z.string(), z.string()).optional(),
        optionalDependencies: z.record(z.string(), z.string()).optional(),
        devDependencies: z.unknown().optional(),
        peerDependencies: z.record(z.string(), z.string()).optional(),
      })
      .loose()
      .parse(JSON.parse(await readFile(path.join(stage, manifestFile), "utf-8")));

    delete manifest.devDependencies;
    manifest.version = versions.get(manifest.name) ?? manifest.version;

    for (const dependencies of [
      manifest.dependencies,
      manifest.optionalDependencies,
      manifest.peerDependencies,
    ]) {
      if (dependencies === undefined) {
        continue;
      }

      for (const [dependency, range] of Object.entries(dependencies)) {
        dependencies[dependency] = resolveRange(dependency, range, workspace, versions);
      }
    }

    await writeFile(path.join(stage, manifestFile), `${JSON.stringify(manifest, null, 2)}\n`);

    return [manifest.name, stage] as const;
  };

  const staging = names.map(stagePackage);
  // The caller deletes the directory after a failure, so no copy can still run then.
  await Promise.allSettled(staging);

  return Object.fromEntries(await Promise.all(staging));
};

export const packStages = (stages: Record<string, string>, directory: string) => {
  const archives: Record<string, string> = {};

  for (const [packageName, stage] of Object.entries(stages)) {
    const archive = path.join(directory, `${path.basename(stage)}.tgz`);
    execFileSync("bun", ["pm", "pack", "--filename", archive, "--ignore-scripts", "--quiet"], {
      cwd: stage,
      stdio: "pipe",
    });
    archives[packageName] = archive;
  }

  return archives;
};

/**
 * Pack projected Changesets versions without changing the workspace.
 * Dist files are copied, not rebuilt, so archives check compatibility, not embedded
 * version metadata or byte-equivalence. Release builds run after versioning.
 */
export const packRelease = async (root: string, names: string[], directory: string) => {
  const plan = await readReleasePlan(root, directory);

  return packStages(await stagePackages(root, names, directory, plan.releases), directory);
};
