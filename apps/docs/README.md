# Monque documentation

This is the source of [ueberBrot.github.io/monque](https://ueberBrot.github.io/monque/). The site uses
Astro Starlight. TypeDoc creates the API reference from the TypeScript sources.

## Run locally

From the repository root:

```bash
vp install
vp run @monque/docs#dev
```

Open the URL that Astro prints, normally `http://localhost:4321/monque/`.

`vp run @monque/docs#build` writes the site to `apps/docs/dist/`. Add `--timings` to see which pages are
slow.

## Edit the docs

- The guides are Markdown and MDX files in `src/content/docs/`.
- The navigation is in `astro.config.mjs`.
- To change the API reference, change the comments of the exported TypeScript declarations.
- The start page is `src/pages/index.astro`. Each of its sections has a folder in `src/landing/`.
- `src/art/` draws the monks, cubes and buildings as SVG. The start page, the page titles and the diagrams
  in `src/diagrams/` use them.
- The colors are in `src/styles/tokens.css`. `src/styles/docs.css` applies them to Starlight.
- For an install command, use `<Install packages="@monque/core" />` from `src/components/install.astro`. It shows
  the command for each package manager. In the docs of a prerelease, it adds `@next` to each Monque package.
- To give a page its own drawing beside the title, add it to `src/components/figures.ts`.

`vp run @monque/docs#test:unit` tests the logic of the demos on the start page. Before you open a pull
request, build the site. The build fails if a link inside the site is broken.
