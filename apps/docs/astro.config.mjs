// @ts-check

import { readFileSync } from "node:fs";
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import astroMermaid from "astro-mermaid";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import starlightLlmsTxt from "starlight-llms-txt";
import starlightThemeNova from "starlight-theme-nova";
import starlightTypeDoc from "starlight-typedoc";
import { z } from "zod";

const corePackageJsonUrl = new URL("../../packages/core/package.json", import.meta.url);

const parsedPackage = z
  .object({ version: z.string() })
  .safeParse(JSON.parse(readFileSync(corePackageJsonUrl, "utf-8")));

const corePackage = parsedPackage.success ? parsedPackage.data : { version: "unknown" };
const coreVersion = corePackage.version;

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

// https://astro.build/config
export default defineConfig({
  compressHTML: true,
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
    processor: unified(),
  },
  site: "https://ueberBrot.github.io",
  base: "/monque",
  integrations: [
    astroMermaid(),
    starlight({
      title: "Monque",
      description: "Run background jobs in Node.js and store them in MongoDB.",
      components: {
        SiteTitle: "./src/components/site-title.astro",
      },
      logo: {
        src: "./src/assets/icon.svg",
        replacesTitle: false,
      },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/ueberbrot/monque" }],
      editLink: {
        baseUrl: "https://github.com/ueberbrot/monque/edit/main/apps/docs/",
      },
      lastUpdated: true,
      customCss: [
        "@fontsource/quicksand/400.css",
        "@fontsource/quicksand/500.css",
        "@fontsource/quicksand/600.css",
        "@fontsource/quicksand/700.css",
        "./src/styles/custom.css",
      ],
      sidebar: [
        {
          label: "Getting started",
          items: [
            { label: "Installation", slug: "getting-started/installation" },
            { label: "Quick start", slug: "getting-started/quick-start" },
            { label: "Upgrade to 2.0", slug: "getting-started/upgrade-to-2" },
          ],
        },
        {
          label: "Core concepts",
          items: [
            { label: "Jobs", slug: "core-concepts/jobs" },
            { label: "Workers", slug: "core-concepts/workers" },
            { label: "Scheduling", slug: "core-concepts/scheduling" },
            { label: "Retries", slug: "core-concepts/retry" },
            { label: "Job management", slug: "core-concepts/management" },
          ],
        },
        {
          label: "Management",
          items: [
            { label: "Management API", slug: "management/surface" },
            { label: "Express adapter", slug: "management/express" },
          ],
        },
        {
          label: "Dashboard",
          items: [
            { label: "Express", slug: "dashboard/express" },
            { label: "Effect", slug: "dashboard/effect" },
            { label: "Docker", slug: "dashboard/docker" },
            { label: "Configuration", slug: "dashboard/configuration" },
            { label: "Screenshots", slug: "dashboard/screenshots" },
          ],
        },
        {
          label: "Advanced",
          items: [
            { label: "Several schedulers", slug: "advanced/atomic-claim" },
            { label: "Change Streams", slug: "advanced/change-streams" },
            { label: "Leases and heartbeats", slug: "advanced/heartbeat" },
            { label: "Production checklist", slug: "advanced/production-checklist" },
          ],
        },
        {
          label: "Integrations",
          items: [
            { label: "Ts.ED", slug: "integrations/tsed" },
            { label: "Effect", slug: "integrations/effect" },
            { label: "Effect host example", slug: "integrations/effect-host" },
            { label: "OpenTelemetry", slug: "integrations/opentelemetry" },
          ],
        },
        {
          label: "Roadmap",
          slug: "roadmap",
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
            content: "https://ueberBrot.github.io/monque/favicon.svg",
          },
        },
      ],
      plugins: [
        starlightLlmsTxt(),
        starlightThemeNova(),
        starlightLinksValidator({
          errorOnRelativeLinks: true,
        }),
        ...apiReferences.map(({ package: name, output, label, entry = "index" }) =>
          starlightTypeDoc({
            output,
            entryPoints: [`../../packages/${name}/src/${entry}.ts`],
            tsconfig: `../../packages/${name}/tsconfig.json`,
            sidebar: { label, collapsed: true },
            typeDoc: {
              // TypeDoc writes no declarations, so internal types need no portable name.
              compilerOptions: { declaration: false, declarationMap: false },
              excludePrivate: true,
              excludeProtected: true,
              excludeInternal: true,
              readme: "none",
              parametersFormat: "table",
              enumMembersFormat: "table",
              useCodeBlocks: true,
              gitRevision: "main",
            },
          }),
        ),
      ],
    }),
  ],
});
