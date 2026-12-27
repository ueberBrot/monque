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

import { rehypeBaseLinks } from "./src/base-links.ts";

const corePackageJsonUrl = new URL("../../packages/core/package.json", import.meta.url);

const parsedPackage = z
  .object({ version: z.string() })
  .safeParse(JSON.parse(readFileSync(corePackageJsonUrl, "utf-8")));

const corePackage = parsedPackage.success ? parsedPackage.data : { version: "unknown" };
const coreVersion = corePackage.version;

const apiReferences = [
  { package: "core", output: "api", label: "Core API" },
  { package: "tsed", output: "api-tsed", label: "Ts.ED API" },
  { package: "management", output: "api-management", label: "Management API" },
  {
    package: "management-express",
    output: "api-management-express",
    label: "Management Express API",
  },
  { package: "dashboard", output: "api-dashboard", label: "Dashboard API" },
  { package: "dashboard-express", output: "api-dashboard-express", label: "Dashboard Express API" },
];

// The workflow `deploy-docs.yml` on `main` sets the base path of each version.
const base = process.env.DOCS_BASE ?? "/monque";

const otherVersion = {
  label: "Version 2",
  href: base === "/monque/v1" ? "/monque/" : "/monque/next/",
};

// https://astro.build/config
export default defineConfig({
  base,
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
    processor: unified({ rehypePlugins: [[rehypeBaseLinks, base]] }),
  },
  site: "https://ueberBrot.github.io",
  integrations: [
    astroMermaid(),
    starlight({
      title: "Monque",
      description:
        "A MongoDB-backed job scheduler for Node.js with atomic locking, exponential backoff, cron scheduling, and event-driven observability.",
      components: {
        SiteTitle: "./src/components/site-title.astro",
      },
      logo: {
        src: "./src/assets/icon.svg",
        replacesTitle: false,
      },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/ueberbrot/monque" }],
      editLink: {
        baseUrl: "https://github.com/ueberbrot/monque/edit/release/1.x/apps/docs/",
      },
      lastUpdated: true,
      routeMiddleware: "./src/route-data.ts",
      customCss: [
        "@fontsource/quicksand/400.css",
        "@fontsource/quicksand/500.css",
        "@fontsource/quicksand/600.css",
        "@fontsource/quicksand/700.css",
        "./src/styles/custom.css",
      ],
      sidebar: [
        {
          label: otherVersion.label,
          link: `https://ueberBrot.github.io${otherVersion.href}`,
          // The header shows this link on wide screens.
          attrs: { class: "md:sl-hidden" },
        },
        {
          label: "Getting Started",
          items: [
            { label: "Installation", slug: "getting-started/installation" },
            { label: "Quick Start", slug: "getting-started/quick-start" },
          ],
        },
        {
          label: "Core Concepts",
          items: [
            { label: "Jobs", slug: "core-concepts/jobs" },
            { label: "Workers", slug: "core-concepts/workers" },
            { label: "Scheduling", slug: "core-concepts/scheduling" },
            { label: "Retry & Backoff", slug: "core-concepts/retry" },
            { label: "Job Management", slug: "core-concepts/management" },
          ],
        },
        {
          label: "Management",
          items: [
            { label: "Management API", slug: "management/surface" },
            { label: "Express Adapter", slug: "management/express" },
          ],
        },
        {
          label: "Dashboard",
          items: [
            { label: "Express Setup", slug: "dashboard/express" },
            { label: "Effect HTTP", slug: "dashboard/effect" },
            { label: "Docker", slug: "dashboard/docker" },
            { label: "Configuration", slug: "dashboard/configuration" },
            { label: "Screenshots", slug: "dashboard/screenshots" },
          ],
        },
        {
          label: "Advanced",
          items: [
            { label: "Atomic Claim Pattern", slug: "advanced/atomic-claim" },
            { label: "Change Streams", slug: "advanced/change-streams" },
            { label: "Heartbeat Mechanism", slug: "advanced/heartbeat" },
            { label: "Production Checklist", slug: "advanced/production-checklist" },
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
          label: "API Reference",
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
        starlightThemeNova({ nav: [otherVersion] }),
        starlightLinksValidator({
          errorOnRelativeLinks: true,
        }),
        ...apiReferences.map(({ package: name, output, label }) =>
          starlightTypeDoc({
            output,
            entryPoints: [`../../packages/${name}/src/index.ts`],
            tsconfig: `../../packages/${name}/tsconfig.json`,
            sidebar: { label, collapsed: true },
            typeDoc: {
              excludePrivate: true,
              excludeProtected: true,
              excludeInternal: true,
              readme: "none",
              parametersFormat: "table",
              enumMembersFormat: "table",
              useCodeBlocks: true,
              gitRevision: "release/1.x",
            },
          }),
        ),
      ],
    }),
  ],
});
