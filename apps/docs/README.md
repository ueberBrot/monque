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
- The styles are in `src/styles/`, the images in `src/assets/`.

Before you open a pull request, run these commands from the repository root:

```bash
vp run @monque/docs#build
vp run lint:api-links
```
