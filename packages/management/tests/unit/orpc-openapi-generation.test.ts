import { describe, expect, it } from "vite-plus/test";

import { generateManagementOpenApiDocument } from "@/index";

describe(generateManagementOpenApiDocument, () => {
  it("generates one document for all calls", async () => {
    const first = generateManagementOpenApiDocument();
    const document = await generateManagementOpenApiDocument();
    await expect(first).resolves.toBe(document);
    await expect(generateManagementOpenApiDocument()).resolves.toBe(document);
  });
});
