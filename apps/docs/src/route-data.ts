import { defineRouteMiddleware } from "@astrojs/starlight/route-data";

import { isPrerelease } from "./versions";

const base = import.meta.env.BASE_URL.replace(/\/$/u, "");

const banner = isPrerelease(base)
  ? {
      content:
        "These docs describe a prerelease. When it is on npm, install each Monque package with the tag next, for example @monque/core@next.",
    }
  : undefined;

/** The fields that change here. Astro generates the full type only when it builds the site. */
interface Page {
  entry: {
    data: {
      banner?: { content: string } | undefined;
    };
  };
}

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const page: Page = locals.starlightRoute;
  const { data } = page.entry;
  data.banner ??= banner;
});
