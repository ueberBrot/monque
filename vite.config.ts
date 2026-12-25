import { strict as effectStrict } from "@effect/tsgo/oxlint-presets";
import ultraciteAntiSlop from "ultracite/oxlint/anti-slop";
import ultraciteCore from "ultracite/oxlint/core";
import { selectJsPlugins } from "ultracite/oxlint/js-plugins";
import ultraciteReact from "ultracite/oxlint/react";
import ultraciteTanstack from "ultracite/oxlint/tanstack";
import ultraciteVitest from "ultracite/oxlint/vitest";
import { defineConfig } from "vite-plus";
import type { OxlintConfig } from "vite-plus/lint";

const ignoredFiles = [
  "**/dist/**",
  "**/.astro/**",
  "**/.vitest/**",
  "**/.agents/**",
  "**/.claude/skills/**",
  "**/.opencode/**",
  ".deepsec/**",
  "**/routeTree.gen.ts",
  "**/playwright-report/**",
  "**/test-results/**",
  "apps/docs/src/content/docs/api*/**",
];

const typedLint = process.env.MONQUE_FAST_LINT !== "1";
const effectTestBlocks = ["it.effect", "it.live"];
const sonarJs = selectJsPlugins(["sonarjs"]);

const vitestPreset: OxlintConfig = {
  ...ultraciteVitest,
  overrides: (ultraciteVitest.overrides ?? []).map((override) => ({
    ...override,
    // Playwright owns .spec files; Vitest owns .test files in this repository.
    files: ["**/*.test.{ts,tsx,js,jsx,mts,cts,mjs,cjs}"],
    rules: {
      ...override.rules,
      // Keep test spacing under the formatter's control.
      "vitest/padding-around-expect-groups": "off",
      "vitest/padding-around-test-blocks": "off",
      "vitest/padding-around-describe-blocks": "off",
      "vitest/padding-around-before-all-blocks": "off",
      "vitest/padding-around-after-all-blocks": "off",
      "vitest/padding-around-before-each-blocks": "off",
      "vitest/padding-around-after-each-blocks": "off",
      // Vitest supports an optional assertion diagnostic message.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      "vitest/expect-expect": [
        "error",
        {
          additionalTestBlockFunctions: effectTestBlocks,
          assertFunctionNames: ["expect", "expectJsonResponse", "assert.*"],
        },
      ],
      "vitest/no-standalone-expect": [
        "error",
        {
          additionalTestBlockFunctions: [
            ...effectTestBlocks,
            "it.effect.each",
            "it.live.each",
            "Effect.gen",
          ],
        },
      ],
      // Preserve exact boolean assertions instead of replacing them with truthiness.
      "vitest/prefer-strict-boolean-matchers": "error",
      "vitest/prefer-to-be-truthy": "off",
      "vitest/prefer-to-be-falsy": "off",
    },
  })),
};

export default defineConfig({
  fmt: {
    ignorePatterns: [...ignoredFiles, "bun.lock"],
    sortImports: {
      newlinesBetween: false,
      internalPattern: ["@/", "@tests/", "@test-utils/"],
      customGroups: [
        // oxlint-disable-next-line sonarjs/no-clear-text-protocols -- Import sorting recognizes HTTP and HTTPS URL specifiers.
        { groupName: "url", elementNamePattern: ["https://**", "http://**"] },
        { groupName: "protocol", elementNamePattern: ["node:*", "bun:*", "npm:*"] },
      ],
      groups: [
        "url",
        ["protocol", "builtin"],
        ["external"],
        { newlinesBetween: true },
        "internal",
        { newlinesBetween: true },
        ["parent", "sibling", "index"],
        "subpath",
        "unknown",
      ],
    },
  },
  lint: {
    env: ultraciteCore.env,
    extends: [ultraciteCore, ultraciteTanstack, ultraciteAntiSlop, vitestPreset, sonarJs],
    jsPlugins: [...(ultraciteAntiSlop.jsPlugins ?? []), ...(sonarJs.jsPlugins ?? [])],
    ignorePatterns: [
      ...(ultraciteCore.ignorePatterns ?? []),
      ...ignoredFiles,
      // Registry-managed shadcn components are formatted but retain upstream code.
      "**/components/ui/**",
    ],
    options: { typeAware: typedLint, typeCheck: typedLint, denyWarnings: true },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["bun:test", "bun:test/**", "node:test", "node:test/**"],
              message:
                "Use Vitest for unit and integration tests, or @effect/vitest for native Effect tests.",
            },
          ],
        },
      ],
      // Public Promise<void> and Effect fiber APIs use void generic arguments.
      "typescript/no-invalid-void-type": ["error", { allowInGenericTypeArguments: true }],
    },
    overrides: [
      {
        files: ["packages/{effect,*-effect,verification}/**", "examples/effect-host/**"],
        plugins: effectStrict.plugins,
        rules: { ...effectStrict.rules, "effecttsgo/any-unknown-in-error-context": "error" },
      },
      {
        files: [
          "packages/effect/tests/**/*.test.ts",
          "packages/management-effect/tests/**/*.test.*",
          "packages/verification/effect-consumer.test.mts",
        ],
        // Sonar does not recognize @effect/vitest registrations; Vitest rejects empty suites.
        rules: { "sonarjs/no-empty-test-file": "off" },
      },
      {
        files: ["**/tests/**"],
        env: { vitest: true },
        // Fixtures and exact assertions distinguish undefined from null and absent keys.
        rules: { "sonarjs/no-undefined-assignment": "off" },
      },
      {
        files: ["packages/core/src/scheduler/services/*.ts"],
        // The rule takes the options of a MongoDB `find()` for the `this` of an array method.
        rules: { "unicorn/no-array-method-this-argument": "off" },
      },
      {
        files: ["packages/tsed/src/decorators/*.ts"],
        // Decorators have PascalCase names.
        rules: { "sonarjs/function-name": ["error", { format: "^[_a-zA-Z][a-zA-Z0-9]*$" }] },
      },
      {
        files: ["packages/tsed/src/monque-module.ts"],
        // Ts.ED calls lifecycle hooks such as $onInit by name.
        rules: { "sonarjs/function-name": ["error", { format: "^[$_a-z][a-zA-Z0-9]*$" }] },
      },
      {
        files: ["packages/tsed/src/config/config.ts"],
        // Ts.ED reads its configuration type from the global TsED namespace.
        rules: { "typescript/no-namespace": ["error", { allowDeclarations: true }] },
      },
      {
        files: ["packages/tsed/tests/**/*.ts"],
        // Ts.ED finds handlers on decorated classes, so each scenario declares its own controllers.
        rules: {
          "eslint/class-methods-use-this": "off",
          "eslint/max-classes-per-file": "off",
          "typescript/no-extraneous-class": "off",
        },
      },
      {
        files: ["packages/*-express/**/*.ts"],
        // Express 5 forwards rejections from async handlers to its error middleware.
        rules: { "oxc/no-async-endpoint-handlers": "off" },
      },
      {
        files: [
          "packages/dashboard/vite.config.ts",
          "apps/dashboard-dev/tests/**/*.ts",
          "scripts/**/*.{ts,mts}",
        ],
        // Development tools run from the PATH that the developer or CI controls.
        rules: { "sonarjs/no-os-command-from-path": "off" },
      },
      {
        files: ["**/*.tsx"],
        // React components use PascalCase, including functions returning conditional JSX.
        rules: { "sonarjs/function-name": ["error", { format: "^[_a-zA-Z][a-zA-Z0-9]*$" }] },
      },
      {
        files: ["**/*.astro"],
        // The JS bridge cannot see imports referenced by the Astro template.
        rules: { "sonarjs/unused-import": "off" },
      },
      {
        files: ["packages/dashboard/**/*.{ts,tsx}", "apps/dashboard-dev/**/*.{ts,tsx}"],
        ...ultraciteReact,
      },
      {
        files: ["packages/dashboard/src/**/*.{ts,tsx}", "apps/dashboard-dev/src/**/*.{ts,tsx}"],
        excludeFiles: ["**/components/ui/**", "**/routeTree.gen.ts"],
        jsPlugins: ["@shadcn/lint"],
        rules: { "shadcn/no-unknown-classes": "error" },
      },
    ],
  },
  run: {
    tasks: {
      "check:tla": {
        command: "bash scripts/ci/check-tla.sh",
        cache: false,
      },
      "test:unit:incremental": {
        command:
          "vp run --filter './packages/*' --filter './apps/*' --filter './examples/*' test:unit:incremental",
        cache: false,
      },
      "verify:consumer": {
        command:
          "vp run --filter @monque/verification --filter @monque/management-effect --filter @monque/dashboard-effect verify:consumer",
        cache: false,
      },
      "lint:effect": {
        command:
          "vp run --filter @monque/effect --filter @monque/management-effect --filter @monque/dashboard-effect lint:effect",
        cache: false,
      },
      benchmark: { command: "vp run @monque/verification#benchmark", cache: false },
      "benchmark:footprint": {
        command: "vp run @monque/verification#benchmark:footprint",
        cache: false,
      },
      "benchmark:cpu": { command: "vp run @monque/verification#benchmark:cpu", cache: false },
      "test:benchmark": { command: "vp run @monque/verification#test:benchmark", cache: false },
      "release:publish": {
        // Build publishable packages only when Changesets takes its publish path.
        command:
          "vp run --filter './packages/*' build && vp exec changeset publish-plan --output .verification/publish-plan.json && bun scripts/verification/pack-publication.mts && vp exec changeset publish --from-pack-dir .verification/publication",
        cache: false,
      },
      "release:version": {
        command: "vp exec changeset version && vp install --lockfile-only --ignore-scripts",
        cache: false,
      },
      "changeset:renovate": {
        command: "bun scripts/renovate-generate-changeset.ts",
        cache: false,
      },
      "check:unused": { command: "knip", cache: false },
      analyze: { command: "fallow", cache: false },
      "analyze:unused": { command: "fallow dead-code", cache: false },
      "analyze:architecture": { command: "fallow architecture", cache: false },
      "analyze:dupes": { command: "fallow duplication", cache: false },
      "analyze:health": { command: "fallow health --hotspots --targets", cache: false },
      "analyze:changes": { command: "fallow audit", cache: false },
      deepsec: {
        command: ["vp install --frozen-lockfile", "vp exec deepsec"],
        cwd: ".deepsec",
        cache: false,
      },
      "deepsec:changes": {
        command: "vp run deepsec process --diff origin/main...HEAD --concurrency 4",
        cache: false,
      },
      sandcastle: { command: "bun .sandcastle/main.ts", cache: false },
      reset: {
        command: "rimraf --glob '**/node_modules' '**/dist' '**/.astro' '**/.vitest'",
        cache: false,
      },
    },
  },
  test: {
    projects: [
      "packages/*/vite.config.ts",
      "apps/dashboard-dev/vite.config.ts",
      "examples/effect-host/vite.config.ts",
      { test: { name: "ci", include: ["scripts/ci/tests/**/*.test.ts"] } },
    ],
  },
  staged: {
    "*": "vp fmt --no-error-on-unmatched-pattern",
    // Typed linting needs full project context, even when only one file is staged.
    "*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}": () => "vp run lint:fix",
    "**/package.json": () => "vp install --frozen-lockfile",
  },
});
