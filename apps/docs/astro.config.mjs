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

const dashboardSetup = "/monque/dashboard/setup/";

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
  redirects: {
    "/getting-started/installation": "/monque/getting-started/quick-start/",
    "/dashboard/express": dashboardSetup,
    "/dashboard/effect": dashboardSetup,
    "/dashboard/screenshots": dashboardSetup,
    "/integrations/effect-host": "/monque/integrations/effect/",
    "/management/express": "/monque/management/surface/",
  },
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
          label: "Start here",
          items: [
            { label: "Quick start", slug: "getting-started/quick-start" },
            { label: "Upgrade to 2.0", slug: "getting-started/upgrade-to-2" },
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
              gitRevision: "main",
            },
          }),
        ),
      ],
    }),
  ],
});
