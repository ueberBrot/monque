import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { z } from "zod";

const versionsSchema = z.record(z.string(), z.string()).default({});

const packageManifestSchema = z.object({
  name: z.string().optional(),
  private: z.boolean().default(false),
  dependencies: versionsSchema,
  optionalDependencies: versionsSchema,
  peerDependencies: versionsSchema,
  engines: versionsSchema,
  workspaces: z
    .object({ catalog: versionsSchema, catalogs: z.record(z.string(), versionsSchema).default({}) })
    .prefault({}),
});

type PackageManifest = z.output<typeof packageManifestSchema>;

const git = (args: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): string =>
  execFileSync("git", args, { encoding: "utf-8", ...options }).trim();

const readFileAt = (ref: string, filePath: string): string | null =>
  git(["ls-tree", ref, "--", filePath]) === "" ? null : git(["show", `${ref}:${filePath}`]);

const readManifestAt = (ref: string, filePath: string): PackageManifest | null => {
  const text = readFileAt(ref, filePath);

  return text === null ? null : packageManifestSchema.parse(JSON.parse(text));
};

const resolveVersion = (
  depName: string,
  version: string,
  rootPkg: PackageManifest | null,
): string => {
  if (!version.startsWith("catalog:") || rootPkg === null) {
    return version;
  }

  const group = version.slice("catalog:".length);
  const { catalog, catalogs } = rootPkg.workspaces;

  return (group ? catalogs[group] : catalog)?.[depName] ?? version;
};

const hasDependencyUpdates = (
  before: PackageManifest,
  after: PackageManifest,
  rootBefore: PackageManifest | null,
  rootAfter: PackageManifest | null,
): boolean => {
  for (const key of ["dependencies", "optionalDependencies"] as const) {
    const prev = before[key];
    const next = after[key];

    for (const [name, rawTo] of Object.entries(next)) {
      const rawFrom = prev[name];

      if (rawFrom === undefined) {
        continue;
      }

      if (resolveVersion(name, rawFrom, rootBefore) !== resolveVersion(name, rawTo, rootAfter)) {
        return true;
      }
    }
  }

  return false;
};

const hasCompatibilityUpdates = (
  before: PackageManifest,
  after: PackageManifest,
  rootBefore: PackageManifest | null,
  rootAfter: PackageManifest | null,
): boolean => {
  if (before.engines.node !== after.engines.node) {
    return true;
  }

  const peers = new Set([
    ...Object.keys(before.peerDependencies),
    ...Object.keys(after.peerDependencies),
  ]);

  for (const name of peers) {
    const from = before.peerDependencies[name];
    const to = after.peerDependencies[name];

    if (from === undefined || to === undefined) {
      return true;
    }

    if (resolveVersion(name, from, rootBefore) !== resolveVersion(name, to, rootAfter)) {
      return true;
    }
  }

  return false;
};

const rootManifestPath = "package.json";
const dashboardDockerfile = "packages/dashboard/Dockerfile";

/** The last stage is the published image. Changes of the other stages only affect its build. */
const readRuntimeImageAt = (ref: string): string | undefined =>
  readFileAt(ref, dashboardDockerfile)
    ?.split("\n")
    .findLast((line) => line.startsWith("FROM "));

const main = async (): Promise<void> => {
  const targetSha = process.env.BASE_SHA;
  const headSha = process.env.HEAD_SHA;

  if (
    targetSha === undefined ||
    headSha === undefined ||
    ![targetSha, headSha].every((sha) => /^[0-9a-f]{40}$/u.test(sha))
  ) {
    throw new Error("BASE_SHA and HEAD_SHA must be full commit SHAs.");
  }

  const baseSha = git(["merge-base", targetSha, headSha]);

  const changedFiles = git(["diff", "--name-only", "-z", baseSha, headSha])
    .split("\0")
    .filter(Boolean);

  if (changedFiles.some((path) => path.startsWith(".changeset/") && path.endsWith(".md"))) {
    console.log("PR already contains a changeset file; nothing to do.");

    return;
  }

  const rootBefore = readManifestAt(baseSha, rootManifestPath);
  const rootAfter = readManifestAt(headSha, rootManifestPath);

  const packagePaths = git(["ls-tree", "-r", "--name-only", "-z", baseSha, "--", "packages"])
    .split("\0")
    .filter((path) => /^packages\/[^/]+\/package\.json$/u.test(path));

  const updatedPackages = new Set<string>();
  const compatibilityUpdates = new Set<string>();

  const relevantPaths = changedFiles.includes(rootManifestPath)
    ? packagePaths
    : packagePaths.filter((path) => changedFiles.includes(path));

  for (const path of relevantPaths) {
    const before = readManifestAt(baseSha, path);
    const after = readManifestAt(headSha, path);

    if (before === null || after === null || after.private || after.name === undefined) {
      continue;
    }

    if (hasCompatibilityUpdates(before, after, rootBefore, rootAfter)) {
      compatibilityUpdates.add(after.name);
    }

    if (hasDependencyUpdates(before, after, rootBefore, rootAfter)) {
      updatedPackages.add(after.name);
    }
  }

  if (
    changedFiles.includes(dashboardDockerfile) &&
    readRuntimeImageAt(baseSha) !== readRuntimeImageAt(headSha)
  ) {
    updatedPackages.add("@monque/dashboard");
  }

  if (compatibilityUpdates.size > 0) {
    throw new Error(
      `Published peer dependencies or Node.js engines changed for ${[...compatibilityUpdates].toSorted().join(", ")}. ` +
        "Add an explicit changeset that classifies and explains the compatibility change.",
    );
  }

  if (updatedPackages.size === 0) {
    console.log("No published dependency updates detected; nothing to do.");

    return;
  }

  const id = createHash("sha256").update(headSha).digest("hex").slice(0, 16);
  const path = `.changeset/renovate-deps-${id}.md`;
  const releases = [...updatedPackages].toSorted().map((name) => `${JSON.stringify(name)}: minor`);
  const content = `---\n${releases.join("\n")}\n---\n\nUpdate runtime dependencies.\n`;

  const directory = await mkdtemp(nodePath.join(tmpdir(), "monque-renovate-index-"));

  try {
    const env = {
      ...process.env,
      GIT_INDEX_FILE: nodePath.join(directory, "index"),
      GIT_AUTHOR_NAME: "github-actions[bot]",
      GIT_AUTHOR_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
      GIT_COMMITTER_NAME: "github-actions[bot]",
      GIT_COMMITTER_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
    };

    git(["read-tree", headSha], { env });
    const blob = git(["hash-object", "-w", "--stdin"], { input: content });
    git(["update-index", "--add", "--cacheinfo", "100644", blob, path], { env });
    const tree = git(["write-tree"], { env });

    const commit = git(["commit-tree", tree, "-p", headSha], {
      env,
      input: "chore(changeset): add renovate deps changeset\n",
    });

    console.log(`Created changeset commit ${commit}`);

    if (process.env.GITHUB_OUTPUT !== undefined && process.env.GITHUB_OUTPUT.length > 0) {
      await appendFile(process.env.GITHUB_OUTPUT, `commit=${commit}\n`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

await main();
