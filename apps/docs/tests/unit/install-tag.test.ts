import { describe, expect, it } from "vite-plus/test";

import { withTag } from "../../src/install-tag";

const command = "bun add @monque/dashboard-express @monque/core express@5 mongodb@7";

describe(withTag, () => {
  it("adds the tag to each Monque package in the docs of the prerelease", () => {
    expect(withTag(command, "/monque/next")).toBe(
      "bun add @monque/dashboard-express@next @monque/core@next express@5 mongodb@7",
    );
  });

  it("keeps the command in the docs of a stable version", () => {
    expect(withTag(command, "/monque")).toBe(command);
  });

  it.each([
    "npm install @monque/core@next mongodb@7",
    'import { Monque } from "@monque/core";',
    "docker run monque/dashboard",
  ])("does not change %s", (code) => {
    expect(withTag(code, "/monque/next")).toBe(code);
  });
});
