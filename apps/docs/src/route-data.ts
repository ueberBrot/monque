import { defineRouteMiddleware } from "@astrojs/starlight/route-data";

import { prereleaseNotice } from "./versions";

interface SidebarEntry {
  label: string;
  entries?: SidebarEntry[];
}

/** The fields that change here. Astro generates the full type only when it builds the site. */
interface Page {
  entry: {
    body?: string | undefined;
    data: {
      banner?: { content: string } | undefined;
    };
  };
  sidebar: SidebarEntry[];
}

const isError = ({ label }: SidebarEntry) => label.endsWith("Error");

/** The API reference has more error classes than other classes, so the errors are at the end of the list. */
const moveErrorsToTheEnd = (entries: SidebarEntry[]): void => {
  entries.sort((a, b) => Number(isError(a)) - Number(isError(b)));

  for (const { entries: children = [] } of entries) {
    moveErrorsToTheEnd(children);
  }
};

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const page: Page = locals.starlightRoute;

  if (page.entry.body?.includes("<Install ") === true) {
    page.entry.data.banner ??= prereleaseNotice(import.meta.env.BASE_URL);
  }

  moveErrorsToTheEnd(page.sidebar);
});
