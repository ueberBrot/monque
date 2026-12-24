import type { OpenAPIV3_1 as OpenAPI } from "@orpc/openapi";
import { OpenAPIGenerator } from "@orpc/openapi";
import { describe, expect, it, vi } from "vite-plus/test";

import { generateManagementOpenApiDocument } from "@/index";

describe(generateManagementOpenApiDocument, () => {
  it("shares a failed generation, then generates one document for all later calls", async () => {
    const failure = new Error("OpenAPI generation failed");
    const gate = Promise.withResolvers<OpenAPI.OpenAPIObject>();

    vi.spyOn(OpenAPIGenerator.prototype, "generate").mockReturnValueOnce(gate.promise);
    const failed = [generateManagementOpenApiDocument(), generateManagementOpenApiDocument()];
    const outcomes = Promise.allSettled(failed);
    gate.reject(failure);
    await expect(outcomes).resolves.toStrictEqual([
      { status: "rejected", reason: failure },
      { status: "rejected", reason: failure },
    ]);

    const first = generateManagementOpenApiDocument();
    const document = await generateManagementOpenApiDocument();
    await expect(first).resolves.toBe(document);
    await expect(generateManagementOpenApiDocument()).resolves.toBe(document);
  });
});
