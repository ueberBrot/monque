// @ts-check

import { readFileSync } from "node:fs";
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import { defineConfig, fontProviders } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import starlightLlmsTxt from "starlight-llms-txt";
import starlightTypeDoc from "starlight-typedoc";
import { z } from "zod";

import { rehypeBaseLinks } from "./src/base-links.ts";
import { codeThemes } from "./src/code-theme.ts";
import { versionOne } from "./src/versions.ts";

const corePackageJsonUrl = new URL("../../packages/core/package.json", import.meta.url);

const { version: coreVersion } = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(corePackageJsonUrl, "utf-8")));

const apiReferences = [
  { package: "core", output: "api", label: "Core API" },
  { package: "effect", output: "api-effect", label: "Effect API" },
  { package: "tsed", output: "api-tsed", label: "Ts.ED API" },
  { package: "management", output: "api-management", label: "Management API" },
  {
    package: "management",
    entry: "contract",
    output: "api-management-contract",
    label: "Management Contract API",
  },
  {
    package: "management-express",
    output: "api-management-express",
    label: "Management Express API",
  },
  { package: "management-effect", output: "api-management-effect", label: "Management Effect API" },
  { package: "dashboard", output: "api-dashboard", label: "Dashboard API" },
  { package: "dashboard-express", output: "api-dashboard-express", label: "Dashboard Express API" },
  { package: "dashboard-effect", output: "api-dashboard-effect", label: "Dashboard Effect API" },
];

// The workflow `deploy-docs.yml` sets the base path of each version.
const base = process.env.DOCS_BASE ?? "/monque";

const otherVersion = versionOne(base);

const rule = "var(--rule)";
const dashboardSetup = `${base}/dashboard/setup/`;

// https://astro.build/config
export default defineConfig({
  base,
  compressHTML: true,
  trailingSlash: "always",
  vite: {
    environments: {
      prerender: {
        resolve: {
          external: ["satteri"],
        },
      },
    },
    define: {
      __MONQUE_CORE_VERSION__: JSON.stringify(coreVersion),
    },
  },
  markdown: {
    processor: unified({
      rehypePlugins: [[rehypeBaseLinks, base]],
    }),
  },
  site: "https://ueberBrot.github.io",
  fonts: [
    {
      provider: fontProviders.npm({ remote: false }),
      name: "Dela Gothic One",
      cssVariable: "--font-display",
      weights: [400],
      styles: ["normal"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["sans-serif"],
      options: { package: "@fontsource/dela-gothic-one" },
    },
    {
      provider: fontProviders.npm({ remote: false }),
      name: "Atkinson Hyperlegible Next Variable",
      cssVariable: "--font-text",
      weights: ["200 800"],
      styles: ["normal"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["sans-serif"],
      options: { package: "@fontsource-variable/atkinson-hyperlegible-next" },
    },
    {
      provider: fontProviders.npm({ remote: false }),
      name: "Atkinson Hyperlegible Mono Variable",
      cssVariable: "--font-code",
      weights: ["200 800"],
      styles: ["normal"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["monospace"],
      options: { package: "@fontsource-variable/atkinson-hyperlegible-mono" },
    },
  ],
  redirects: {
    "/getting-started/installation": `${base}/getting-started/quick-start/`,
    "/dashboard/express": dashboardSetup,
    "/dashboard/effect": dashboardSetup,
    "/dashboard/screenshots": dashboardSetup,
    "/integrations/effect-host": `${base}/integrations/effect/`,
    "/management/express": `${base}/management/surface/`,
  },
  integrations: [
    starlight({
      title: "Monque",
      description: "Run background jobs in Node.js and store them in MongoDB.",
      components: {
        Head: "./src/components/head.astro",
        Header: "./src/components/header.astro",
        MarkdownContent: "./src/components/markdown-content.astro",
        PageTitle: "./src/components/page-title.astro",
        SiteTitle: "./src/components/site-title.astro",
        TableOfContents: "./src/components/table-of-contents.astro",
        ThemeSelect: "./src/components/theme-select.astro",
      },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/ueberbrot/monque" }],
      editLink: {
        baseUrl: "https://github.com/ueberbrot/monque/edit/main/apps/docs/",
      },
      lastUpdated: true,
      disable404Route: true,
      routeMiddleware: "./src/route-data.ts",
      customCss: ["./src/styles/tokens.css", "./src/styles/docs.css"],
      pagefind: {
        // The titles of the API reference repeat the words of the guides.
        ranking: { pageLength: 0.5, termFrequency: 1, metaWeights: { title: 0.5 } },
        index: { excludeSelectors: ['a[href*="/blob/main/packages/"]'] },
      },
      expressiveCode: {
        themes: codeThemes,
        defaultProps: {
          wrap: true,
          hangingIndent: 2,
          overridesByLang: { "bash,sh": { frame: "none" } },
        },
        styleOverrides: {
          borderRadius: "12px",
          borderColor: rule,
          codeFontFamily: "var(--mono)",
          codeFontSize: "0.9rem",
          uiFontFamily: "var(--text)",
          uiFontSize: "0.9375rem",
          focusBorder: "var(--focus)",
          frames: {
            shadowColor: "transparent",
            editorTabBarBackground: "var(--code)",
            editorTabBarBorderBottomColor: rule,
            editorActiveTabIndicatorTopColor: "var(--orange)",
            editorActiveTabIndicatorBottomColor: "transparent",
            tooltipSuccessBackground: "var(--stone)",
            tooltipSuccessForeground: "var(--on-stone)",
          },
        },
      },
      sidebar: [
        {
          label: otherVersion.label,
          link: `https://ueberBrot.github.io${otherVersion.href}`,
          // The header shows this link on wide screens.
          attrs: { class: "md:sl-hidden" },
        },
        {
          label: "Start here",
          items: [
            { label: "Quick start", slug: "getting-started/quick-start" },
            { label: "Packages", slug: "getting-started/packages" },
            { label: "Upgrade to 2.0", slug: "getting-started/upgrade-to-2" },
            { label: "Roadmap", slug: "roadmap" },
          ],
        },
        {
          label: "Jobs and workers",
          items: [
            { label: "Jobs", slug: "core-concepts/jobs" },
            { label: "Workers", slug: "core-concepts/workers" },
            { label: "Recurring jobs", slug: "core-concepts/scheduling" },
            { label: "Retries", slug: "core-concepts/retry" },
            { label: "Read and change jobs", slug: "core-concepts/management" },
            { label: "Scheduler options", slug: "core-concepts/options" },
          ],
        },
        {
          label: "Production",
          items: [
            { label: "Checklist", slug: "advanced/production-checklist" },
            { label: "Several processes", slug: "advanced/atomic-claim" },
            { label: "Crashes and leases", slug: "advanced/heartbeat" },
            { label: "Change Streams", slug: "advanced/change-streams" },
            { label: "Testing", slug: "advanced/testing" },
          ],
        },
        {
          label: "Dashboard and API",
          items: [
            { label: "Set up the Dashboard", slug: "dashboard/setup" },
            { label: "Dashboard configuration", slug: "dashboard/configuration" },
            { label: "Dashboard with Docker", slug: "dashboard/docker" },
            { label: "Management API", slug: "management/surface" },
            { label: "HTTP API", slug: "management/http-api" },
          ],
        },
        {
          label: "Integrations",
          items: [
            { label: "Ts.ED", slug: "integrations/tsed" },
            { label: "Effect", slug: "integrations/effect" },
            { label: "OpenTelemetry", slug: "integrations/opentelemetry" },
          ],
        },
        {
          label: "API reference",
          items: apiReferences.map(({ output, label }) => ({
            label,
            collapsed: true,
            items: [{ autogenerate: { directory: output, collapsed: true } }],
          })),
        },
      ],
      head: [
        {
          tag: "meta",
          attrs: {
            property: "og:image",
            content: `https://ueberBrot.github.io${base}/social-card.png`,
          },
        },
        { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
        { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
      ],
      plugins: [
        starlightLlmsTxt({ promote: ["getting-started/quick-start", "getting-started/packages"] }),
        starlightLinksValidator({
          errorOnRelativeLinks: true,
        }),
        ...apiReferences.map(({ package: name, output, entry = "index" }) =>
          starlightTypeDoc({
            output,
            entryPoints: [`../../packages/${name}/src/${entry}.ts`],
            tsconfig: `../../packages/${name}/tsconfig.json`,
            typeDoc: {
              // TypeDoc writes no declarations, so internal types need no portable name.
              compilerOptions: { declaration: false, declarationMap: false },
              // `vp lint` checks the types. The shadcn components do not meet our strict options.
              skipErrorChecking: name === "dashboard",
              parametersFormat: "table",
              enumMembersFormat: "table",
              useCodeBlocks: true,
              // Node.js documents the members that a class inherits from it.
              excludeExternals: true,
              // The links to the source have paths from the repository root.
              displayBasePath: "../..",
              disableGit: true,
              sourceLinkTemplate: "https://github.com/ueberBrot/monque/blob/main/{path}#L{line}",
            },
          }),
        ),
      ],
    }),
  ],
});
