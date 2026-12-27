import { getEntry, render } from "astro:content";

import { withBase } from "./base-links";

/** The link to a page of the docs. The build stops if the page or the heading does not exist. */
export const page = async (id: string, heading?: string): Promise<string> => {
  const entry = await getEntry("docs", id);

  if (!entry) {
    throw new Error(`The docs have no page ${id}`);
  }

  const link = withBase(`/monque/${id}/`, import.meta.env.BASE_URL.replace(/\/$/u, ""));

  if (heading === undefined) {
    return link;
  }

  const { headings } = await render(entry);

  if (!headings.some(({ slug }) => slug === heading)) {
    throw new Error(`The page ${id} has no heading ${heading}`);
  }

  return `${link}#${heading}`;
};
