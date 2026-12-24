import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";

const root = process.cwd();
const temporary = await mkdtemp(path.join(tmpdir(), "monque-lint-audit-"));
const checkout = path.join(temporary, "checkout");

const run = (cwd: string, command: string, args: string[]) =>
  spawnSync(command, args, { cwd, encoding: "utf-8", maxBuffer: 1024 ** 3 });

const execute = (cwd: string, command: string, args: string[]) => {
  const { status, stdout, stderr } = run(cwd, command, args);

  if (status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${stdout}${stderr}`);
  }

  return stdout;
};

const reportSchema = z.object({
  diagnostics: z.array(z.object({ code: z.string(), filename: z.string() })),
});

const areaOf = (file: string) => {
  const [group = "", name = "", folder = ""] = file.split("/");

  return group === "packages" ? `${name}/${folder === "src" ? "src" : "other"}` : group;
};

const removeInlineSuppressions = async () => {
  const files = execute(checkout, "git", [
    "ls-files",
    "vite.config.ts",
    "packages",
    "apps",
    "examples",
    "scripts",
  ])
    .split("\n")
    .filter((file) => /\.(?:ts|tsx|mts)$/u.test(file) && !file.includes(".gen."));

  await Promise.all(
    files.map(async (file) => {
      const target = path.join(checkout, file);
      const source = await readFile(target, "utf-8");

      const stripped = source
        .replaceAll(/(?:oxlint|eslint)-(?=disable|enable)/gu, "ignored-")
        .replaceAll("@effect-diagnostics", "ignored-effect-diagnostics");

      if (stripped !== source) {
        await writeFile(target, stripped);
      }
    }),
  );
};

/** The Vitest preset above the lint block only turns off spacing and matcher rules, so it stays. */
const enableRepositoryRules = async () => {
  const target = path.join(checkout, "vite.config.ts");
  const config = await readFile(target, "utf-8");
  const [before = "", lintAndRest = ""] = config.split("\n  lint: {\n");
  const [lint = "", after = ""] = lintAndRest.split("\n  run: {\n");
  await writeFile(
    target,
    `${before}\n  lint: {\n${lint.replaceAll(': "off"', ': "error"')}\n  run: {\n${after}`,
  );
};

if (execute(root, "git", ["status", "--porcelain"]) !== "") {
  throw new Error("Commit your changes first. The audit reads the last commit.");
}

try {
  execute(root, "git", ["worktree", "add", "--detach", checkout, "HEAD"]);
  execute(checkout, "bun", ["install", "--frozen-lockfile"]);
  execute(checkout, "vp", ["run", "--filter", "./packages/*", "build"]);
  await removeInlineSuppressions();
  await enableRepositoryRules();

  // Lint exits with an error when it has findings.
  const { stdout, stderr } = run(checkout, "vp", [
    "exec",
    "effect-tsgo",
    "vp",
    "lint",
    "--format=json",
  ]);

  if (!stdout.includes("{")) {
    throw new Error(`Lint returned no report: ${stderr}`);
  }

  const { diagnostics } = reportSchema.parse(JSON.parse(stdout.slice(stdout.indexOf("{"))));

  const rules = [...Map.groupBy(diagnostics, ({ code }) => code)]
    .map(([rule, findings]) => ({
      rule,
      total: findings.length,
      areas: Object.fromEntries(
        [...Map.groupBy(findings, ({ filename }) => areaOf(filename))].map(([area, inArea]) => [
          area,
          inArea.length,
        ]),
      ),
    }))
    .toSorted((a, b) => b.total - a.total);

  console.log(JSON.stringify({ total: diagnostics.length, rules }, null, 2));
} finally {
  run(root, "git", ["worktree", "remove", "--force", checkout]);
  await rm(temporary, { recursive: true, force: true });
}
