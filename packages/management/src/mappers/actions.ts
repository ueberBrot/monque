import type { BulkOperationResult } from "@monque/core";

import type { BulkActionResultDto } from "../schemas/index.js";

export const toBulkActionResultDto = function toBulkActionResultDto(
  result: BulkOperationResult,
): BulkActionResultDto {
  return {
    count: result.count,
    errors: result.errors.map((error) => ({
      jobId: error.jobId,
      error: error.error,
    })),
  };
};
