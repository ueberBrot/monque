/**
 * Provider type constants for DI scanning.
 *
 * These constants are used to categorize providers registered with Ts.ED's
 * dependency injection container, enabling MonqueModule to discover and
 * register jobs automatically.
 */
export const ProviderTypes = {
  /** Provider type for @JobController decorated classes */
  JOB_CONTROLLER: "monque:job-controller",
  /** Provider type for cron job handlers */
  CRON: "monque:cron",
} as const;

export type ProviderType = (typeof ProviderTypes)[keyof typeof ProviderTypes];
