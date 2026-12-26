import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vite-plus/test";

type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;

interface JsonObject {
  [key: string]: JsonValue;
}

interface Files {
  [path: string]: JsonObject;
}

const generator = fileURLToPath(new URL("../../renovate-generate-changeset.ts", import.meta.url));
const directories: string[] = [];

const repository = () => {
  const cwd = mkdtempSync(nodePath.join(tmpdir(), "monque-renovate-"));
  directories.push(cwd);
  const output = nodePath.join(cwd, ".git", "output");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf-8", stdio: "pipe" }).trim();

  const writeText = (path: string, text: string) => {
    mkdirSync(nodePath.dirname(nodePath.join(cwd, path)), { recursive: true });
    writeFileSync(nodePath.join(cwd, path), text);
  };

  const write = (path: string, value: JsonObject) => {
    writeText(path, JSON.stringify(value));
  };

  const writeAll = (files: Files) => {
    for (const [path, value] of Object.entries(files)) {
      write(path, value);
    }
  };

  const commit = () => {
    git("add", "-A");
    git("commit", "--quiet", "--no-verify", "-m", "fixture");

    return git("rev-parse", "HEAD");
  };

  const generate = (base: string, head: string) => {
    rmSync(output, { force: true });

    const result = spawnSync(process.execPath, [generator], {
      cwd,
      env: { ...process.env, BASE_SHA: base, HEAD_SHA: head, GITHUB_OUTPUT: output },
      encoding: "utf-8",
    });

    return {
      result,
      generated: existsSync(output)
        ? readFileSync(output, "utf-8").trim().replace("commit=", "")
        : null,
    };
  };

  git("init", "--quiet");
  git("config", "user.email", "ci@example.invalid");
  git("config", "user.name", "CI test");

  return { cwd, git, writeText, write, writeAll, commit, generate };
};

describe("Renovate changesets", () => {
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("generates a changeset commit from pinned PR manifests without executing or checking out PR files", () => {
    const { cwd, git, writeText, write, commit, generate } = repository();
    write("package.json", { workspaces: { catalog: { mongodb: "6.0.0" } } });
    write("packages/core/package.json", {
      name: "@monque/core",
      dependencies: { mongodb: "catalog:" },
    });
    write("packages/private/package.json", {
      name: "private",
      private: true,
      dependencies: { mongodb: "catalog:" },
    });
    const base = commit();
    write("package.json", {
      workspaces: { catalog: { mongodb: "7.0.0" } },
      scripts: { prepare: "touch untrusted-code-ran" },
    });
    writeText("scripts/renovate-generate-changeset.ts", "throw new Error('untrusted')");
    const head = commit();
    write("packages/core/package.json", {
      name: "@monque/core",
      dependencies: { mongodb: "99.0.0" },
    });
    commit();
    git("checkout", "--quiet", base);
    const { result, generated } = generate(base, head);
    expect(result.status, result.stderr).toBe(0);
    expect(git("rev-parse", `${generated}^`)).toBe(head);
    const changesetPath = git("diff", "--name-only", head, `${generated}`);
    expect(changesetPath).toMatch(/^\.changeset\/renovate-deps-[0-9a-f]{16}\.md$/u);
    expect({
      changeset: git("show", `${generated}:${changesetPath}`),
      generator: git("show", `${generated}:scripts/renovate-generate-changeset.ts`),
    }).toStrictEqual({
      changeset: '---\n"@monque/core": minor\n---\n\nUpdate runtime dependencies.',
      generator: "throw new Error('untrusted')",
    });
    expect({
      ranUntrustedCode: existsSync(nodePath.join(cwd, "untrusted-code-ran")),
      head: git("rev-parse", "HEAD"),
      status: git("status", "--porcelain"),
    }).toStrictEqual({ ranUntrustedCode: false, head: base, status: "" });
  });

  it("lists each published package with a changed runtime dependency once, in sorted order", () => {
    const { git, write, commit, generate } = repository();

    const update = (version: string) => {
      write("package.json", { workspaces: { catalogs: { runtime: { express: version } } } });

      for (const [name, manifest] of Object.entries<JsonObject>({
        zeta: { dependencies: { mongodb: version, zod: version } },
        optional: { optionalDependencies: { mongodb: version } },
        catalog: { dependencies: { express: "catalog:runtime" } },
        adapter: { dependencies: { "@monque/core": version } },
        unchanged: { dependencies: { mongodb: "6.0.0" } },
        "dev-only": { devDependencies: { tooling: version } },
        private: { private: true, dependencies: { mongodb: version } },
      })) {
        write(`packages/${name}/package.json`, { name: `@monque/${name}`, ...manifest });
      }

      write("apps/demo/package.json", { name: "demo", dependencies: { mongodb: version } });

      return commit();
    };

    const base = update("6.0.0");
    const head = update("7.0.0");
    const { result, generated } = generate(base, head);
    expect(result.status, result.stderr).toBe(0);
    const path = git("diff", "--name-only", head, `${generated}`);
    expect(git("show", `${generated}:${path}`)).toBe(
      '---\n"@monque/adapter": minor\n"@monque/catalog": minor\n"@monque/optional": minor\n"@monque/zeta": minor\n---\n\nUpdate runtime dependencies.',
    );
  });

  it.each([
    {
      image: "runtime",
      build: "24.1.0",
      runtime: "1.31.0",
      release: '+"@monque/dashboard": minor',
    },
    { image: "build", build: "24.2.0", runtime: "1.30.0", release: null },
  ])("adds $release for a new $image image of the Dashboard", (updated) => {
    const { git, writeText, commit, generate } = repository();

    const update = (node: string, nginx: string) => {
      writeText(
        "packages/dashboard/Dockerfile",
        `FROM node:${node} AS build\nRUN build\n\nFROM nginx:${nginx} AS runtime\nCOPY --from=build /app /app\n`,
      );

      return commit();
    };

    const base = update("24.1.0", "1.30.0");
    const { result, generated } = generate(base, update(updated.build, updated.runtime));
    expect(result.status, result.stderr).toBe(0);

    const release =
      generated === null
        ? null
        : git("show", "--format=", generated)
            .split("\n")
            .find((line) => line.startsWith('+"'));

    expect(release).toBe(updated.release);
  });

  it.each<{ name: string; before: Files; after: Files }>([
    {
      name: "only a development dependency changes",
      before: {
        "package.json": { workspaces: { catalog: { tooling: "1.0.0" } } },
        "packages/core/package.json": {
          name: "@monque/core",
          devDependencies: { tooling: "catalog:", "@monque/adapter": "^0.1.0" },
        },
      },
      after: {
        "package.json": { workspaces: { catalog: { tooling: "2.0.0" } } },
        "packages/core/package.json": {
          name: "@monque/core",
          devDependencies: { tooling: "catalog:", "@monque/adapter": "^0.2.0" },
        },
      },
    },
    {
      name: "only the lockfile changes",
      before: {
        "packages/core/package.json": {
          name: "@monque/core",
          dependencies: { mongodb: "^6.0.0" },
        },
        "bun.lock": { packages: { mongodb: "6.0.0" } },
      },
      after: { "bun.lock": { packages: { mongodb: "6.1.0" } } },
    },
    {
      name: "the PR already has a changeset",
      before: {
        "packages/adapter/package.json": {
          name: "@monque/adapter",
          dependencies: { mongodb: "6.0.0" },
          peerDependencies: { express: "^5.2.1" },
          engines: { node: ">=22.12.0" },
        },
      },
      after: {
        "packages/adapter/package.json": {
          name: "@monque/adapter",
          dependencies: { mongodb: "7.0.0" },
          peerDependencies: { express: "^5.3.0" },
          engines: { node: ">=24.22.1" },
        },
        ".changeset/compatibility.md": {},
      },
    },
  ])("generates no changeset when $name", ({ before, after }) => {
    const { writeAll, commit, generate } = repository();
    writeAll(before);
    const base = commit();
    writeAll(after);
    const { result, generated } = generate(base, commit());
    expect(result.status, result.stderr).toBe(0);
    expect(generated).toBeNull();
  });

  it.each<{ name: string; before: Files; after: Files }>([
    {
      name: "a peer dependency",
      before: {
        "packages/adapter/package.json": {
          name: "@monque/adapter",
          peerDependencies: { "@monque/core": "^1.15.1" },
        },
      },
      after: {
        "packages/adapter/package.json": {
          name: "@monque/adapter",
          peerDependencies: { "@monque/core": "^1.18.0" },
        },
      },
    },
    {
      name: "a peer dependency in the catalog",
      before: {
        "package.json": { workspaces: { catalog: { express: "^5.2.1" } } },
        "packages/adapter/package.json": {
          name: "@monque/adapter",
          peerDependencies: { express: "catalog:" },
        },
      },
      after: { "package.json": { workspaces: { catalog: { express: "^5.3.0" } } } },
    },
    {
      name: "Node.js",
      before: {
        "packages/adapter/package.json": {
          name: "@monque/adapter",
          engines: { node: ">=22.12.0" },
        },
      },
      after: {
        "packages/adapter/package.json": {
          name: "@monque/adapter",
          engines: { node: ">=24.22.1" },
        },
      },
    },
  ])("requires an explicit changeset for a higher minimum of $name", ({ before, after }) => {
    const { writeAll, commit, generate } = repository();
    writeAll(before);
    const base = commit();
    writeAll(after);
    const { result, generated } = generate(base, commit());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("changed for @monque/adapter. Add an explicit changeset");
    expect(generated).toBeNull();
  });

  it("ignores changes that reached the target branch after the PR started", () => {
    const { git, write, commit, generate } = repository();

    const setVersions = (tooling: string, express: string) => {
      write("package.json", { workspaces: { catalog: { tooling, express } } });

      return commit();
    };

    write("packages/adapter/package.json", {
      name: "@monque/adapter",
      dependencies: { express: "catalog:" },
    });
    const start = setVersions("1.0.0", "5.0.0");
    const target = setVersions("1.0.0", "5.1.0");
    git("checkout", "--quiet", start);
    const { result, generated } = generate(target, setVersions("2.0.0", "5.0.0"));
    expect(result.status, result.stderr).toBe(0);
    expect(generated).toBeNull();
  });

  it.each([
    { path: "packages/core/package.json", text: "{not JSON" },
    { path: "package.json", text: '{"workspaces":["packages/*"],"catalog":{"mongodb":"7.0.0"}}' },
  ])("fails for $path with the content $text", ({ path, text }) => {
    const { writeAll, writeText, commit, generate } = repository();
    writeAll({ "package.json": {}, "packages/core/package.json": { name: "@monque/core" } });
    const base = commit();
    writeText(path, text);
    const { result, generated } = generate(base, commit());
    expect(result.status).not.toBe(0);
    expect(generated).toBeNull();
  });

  it("rejects revision expressions in place of pinned commit SHAs", () => {
    const { write, commit, generate } = repository();
    write("package.json", {});
    const head = commit();

    for (const revision of ["HEAD", "--help", `${head}:package.json`, ""]) {
      const { result, generated } = generate(revision, head);
      expect(result.status).not.toBe(0);
      expect(generated).toBeNull();
    }
  });
});
