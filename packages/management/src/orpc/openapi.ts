import { OpenAPIGenerator } from "@orpc/openapi";
import type { OpenAPIV3_1 as OpenAPI } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod";

import { managementContract } from "./contract.js";

declare const __MONQUE_MANAGEMENT_PACKAGE_VERSION__: string;

const MANAGEMENT_OPENAPI_VERSION =
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- The build injects this constant; typeof also supports source use where the identifier is absent.
  typeof __MONQUE_MANAGEMENT_PACKAGE_VERSION__ === "string"
    ? __MONQUE_MANAGEMENT_PACKAGE_VERSION__
    : "0.0.0";

let cachedDocument: Promise<OpenAPI.OpenAPIObject> | null = null;

const generateDocument = async (): Promise<OpenAPI.OpenAPIObject> => {
  const generator = new OpenAPIGenerator({ converters: [new ZodToJsonSchemaConverter()] });

  return await generator.generate(managementContract, {
    version: "3.1.1",
    base: {
      info: {
        title: "Monque Management API",
        version: MANAGEMENT_OPENAPI_VERSION,
      },
    },
    errorResponseBodySchema: () => ({ $ref: "#/components/schemas/ManagementError" }),
  });
};

/**
 * Generate an OpenAPI 3.1 document for the Monque management API.
 *
 * The document includes every v1 route, including mutation routes that may return `403`
 * at runtime when the configured scheduler facade does not support them.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export const generateManagementOpenApiDocument =
  async function generateManagementOpenApiDocument(): Promise<OpenAPI.OpenAPIObject> {
    cachedDocument ??= generateDocument();
    const document = cachedDocument;

    try {
      return await document;
    } catch (error) {
      // The next call tries again.
      if (cachedDocument === document) {
        cachedDocument = null;
      }

      throw error;
    }
  };
