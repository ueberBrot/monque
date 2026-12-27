import { describe, expect, it } from "vite-plus/test";

import { withTag } from "../../src/install-tag";

const packages = "@monque/dashboard-express @monque/core express@5 mongodb@7";

describe(withTag, () => {
  it("adds the tag to each Monque package in the docs of the prerelease", () => {
    expect(withTag(packages, "/monque/next")).toBe(
      "@monque/dashboard-express@next @monque/core@next express@5 mongodb@7",
    );
  });

  it("keeps the packages in the docs of a stable version", () => {
    expect(withTag(packages, "/monque")).toBe(packages);
  });
});
