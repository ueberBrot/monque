# Monque

When writing or reviewing documentation, follow the [coding standards](./CODING_STANDARDS.md).

### pstack

For pstack tasks, use the [project models](.agents/pstack-models.md).

### Packages

Only packages with `effect` in their name may use Effect, and
`packages/verification`, which tests them. The others are plain TypeScript.
`@monque/effect` wraps the public API of `@monque/core`, and each framework has
its own adapter package. Run `vp test run --project ci` after you change a
dependency.

`.semguard/rules` holds these boundaries. Run `vp run lint:semguard` after you
move code or change imports. Add a case to `scripts/ci/tests/semguard.test.ts`
for each new rule.

`spec/` holds Spock models of the queue. Run `vp run check:models` after you
change one, or change the order of steps that it describes.

### Dashboard components

`packages/dashboard/src/components/ui` holds the unchanged shadcn components. Put
your changes in a component outside this folder. To update a file, run
`vp exec shadcn add <name> --overwrite --yes` in `packages/dashboard`, then
`vp fmt`.

### Dependency skills

Before changing code that uses a dependency, run `vp run skills list` from the
repository root and load the most specific matching skill with
`vp run skills load <package>#<skill>`. The root `package.json` defines the
permitted package sources. Apply the installed skill before editing. If no skill
matches, use the installed source and first-party documentation.

### Effect

Before writing or reviewing Effect code, read
`packages/effect/node_modules/effect/AGENTS.md`, the relevant examples in its
`ai-docs/src/`, and the source of the modules being used in its `src/`. Use these
installed files to check v4 APIs and behavior. Run `vp run lint:effect` after
Effect changes.
For native Effect time tests, read
`packages/effect/node_modules/@effect/vitest/AGENTS.md` and use `it.effect` with
`TestClock`.

### Issue tracker

Issues and specs are tracked in GitHub Issues for `ueberBrot/monque`.
See `docs/agents/issue-tracker.md` for tracker commands.

### Triage labels

Use the default five-label triage vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: root `GLOSSARY.md` plus `docs/adr/`. See `docs/agents/domain.md`.

### Reviewing uncommitted work

When reviewing work before a commit, compare the working tree against the merge-base
with the requested base: `git diff "$(git merge-base <base> HEAD)"`.
Also read relevant untracked files from `git ls-files --others --exclude-standard`.
A `<base>...HEAD` comparison covers committed changes only; an empty commit
diff does not mean there is no work to review. Use the user's request as the spec when
it describes the work without a separate ticket or spec file.

## Testing

Test runtime behavior. Don't write tests for guarantees already enforced by the type system.

While editing, run the narrowest check that covers the change:

- `vp run <package>#test:unit`, for example `vp run @monque/management#test:unit`,
  tests one package.
- `vp run test:unit:incremental` tests every package affected since its last run.
- `vp run type-check` builds the packages and runs lint and type checks. Don't run
  `vp run lint` as well; it repeats the same checks.

Before finishing, run `vp run check` and `vp run test:unit`. Run a package's
`test:integration` task when its database or adapter behavior changes.
