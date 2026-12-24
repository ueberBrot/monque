import type { Collection } from "mongodb";
import type { Mock } from "vite-plus/test";

import type { MockFunction } from "./mock-function.js";

/** The heartbeat writes among all `updateMany` calls. Recovery uses the same collection method. */
export const renewals = (updateMany: Mock<MockFunction<Collection["updateMany"]>>) =>
  updateMany.mock.calls.filter(([filter]) => "claimId" in filter);
