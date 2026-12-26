import { inject } from "vite-plus/test";

declare module "vitest" {
  export interface ProvidedContext {
    coreMongoUri: string;
  }
}

export const getMongoUrl = function getMongoUrl(): string {
  return inject("coreMongoUri");
};
