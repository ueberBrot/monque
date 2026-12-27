import { withBase } from "./base-links";

const base = import.meta.env.BASE_URL.replace(/\/$/u, "");

const sources = import.meta.glob<string>("./content/docs/**/*.mdx", {
  eager: true,
  import: "default",
  query: "?raw",
});

/** The link to a guide, or to one of its headings. The build stops if one of them does not exist. */
export const page = (id: string, heading?: string): string => {
  const source = sources[`./content/docs/${id}.mdx`];

  if (source === undefined) {
    throw new Error(`The docs have no page ${id}`);
  }

  const link = withBase(`/monque/${id}/`, base);

  if (heading === undefined) {
    return link;
  }

  if (!source.includes(`# ${heading}\n`)) {
    throw new Error(`The page ${id} has no heading ${heading}`);
  }

  return `${link}#${heading.toLowerCase().replaceAll(" ", "-")}`;
};
