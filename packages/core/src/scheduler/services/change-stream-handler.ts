import type { Collection, ChangeStreamDocument } from "mongodb";

import type { EmitEvent } from "@/events";
import { JobStatus } from "@/jobs";
import { isNonEmptyName, toError } from "@/shared";

import type { MonqueClock } from "../types.js";
import type { PendingNotificationSink } from "./pending-notification-router.js";

interface StreamDependencies {
  readonly collection: Collection;
  readonly isRunning: () => boolean;
  readonly emit: EmitEvent;
  readonly clock: Pick<MonqueClock, "setTimer">;
}

interface StreamCursor {
  connected: boolean;
  /** Never rejects, and closes only once. */
  readonly close: () => Promise<void>;
}

/** From one `setup()` to the next one or to `close()`, across reconnects. */
interface StreamLifetime {
  attempts: number;
  cursor: StreamCursor | null;
  cancelReconnect?: () => void;
}

const MAX_RECONNECT_ATTEMPTS = 3;

/**
 * How long the driver can take to resume a stream before a new one replaces it. By default, it waits
 * so long for a server.
 */
const RESUME_TIMEOUT = 30_000;

/** Every write that makes a job pending or changes its date. */
const pipeline = [
  {
    $match: {
      $or: [
        {
          operationType: { $in: ["insert", "replace"] },
          "fullDocument.status": JobStatus.PENDING,
        },
        {
          operationType: "update",
          $or: [
            { "updateDescription.updatedFields.status": JobStatus.PENDING },
            { "updateDescription.updatedFields.nextRunAt": { $exists: true } },
          ],
        },
      ],
    },
  },
  {
    $project: {
      _id: 1,
      operationType: 1,
      "fullDocument.name": 1,
      "fullDocument.status": 1,
      "fullDocument.nextRunAt": 1,
    },
  },
];

/** Wakes the scheduler for writes of every process, and reconnects after errors. */
export class ChangeStreamHandler {
  private readonly ctx: StreamDependencies;
  private readonly pendingNotifications: PendingNotificationSink;
  private lifetime: StreamLifetime | null = null;
  private readonly closings = new Set<Promise<void>>();
  private disposed = false;
  constructor(ctx: StreamDependencies, pendingNotifications: PendingNotificationSink) {
    this.ctx = ctx;
    this.pendingNotifications = pendingNotifications;
  }
  /** Open a stream. It replaces the current one. */
  setup(): void {
    if (this.disposed || !this.ctx.isRunning()) {
      return;
    }

    const previous = this.lifetime;
    const lifetime: StreamLifetime = { attempts: 0, cursor: null };
    // Replace it before closing, because listeners of a closing cursor can call this method.
    this.lifetime = lifetime;

    if (previous) {
      void this.release(previous);
    }

    if (this.isCurrent(lifetime)) {
      this.open(lifetime);
    }
  }
  /** Close the stream. A later `setup()` opens another one. */
  async close(): Promise<void> {
    const { lifetime } = this;
    this.lifetime = null;
    this.pendingNotifications.setChangeStreamActive(false);

    if (lifetime) {
      await this.track(this.finish(lifetime));
    }
  }
  /** Close the stream for good, and wait for every cursor that still closes. */
  async dispose(): Promise<void> {
    this.disposed = true;

    try {
      await this.close();
    } finally {
      await Promise.allSettled(this.closings);
    }
  }
  private async finish(lifetime: StreamLifetime): Promise<void> {
    await this.release(lifetime);

    if (lifetime.cursor?.connected === true) {
      this.ctx.emit("changestream:closed", undefined);
    }
  }
  private async release({ cursor, cancelReconnect }: StreamLifetime): Promise<void> {
    cancelReconnect?.();

    if (cursor) {
      await this.track(cursor.close());
    }
  }
  private async track(closing: Promise<void>): Promise<void> {
    this.closings.add(closing);

    try {
      await closing;
    } finally {
      this.closings.delete(closing);
    }
  }
  private isCurrent(lifetime: StreamLifetime, cursor: StreamCursor | null = null): boolean {
    return this.lifetime === lifetime && (cursor === null || lifetime.cursor === cursor);
  }
  private open(lifetime: StreamLifetime): void {
    let cursor: StreamCursor | null = null;

    try {
      const stream = this.ctx.collection.watch(pipeline, { fullDocument: "updateLookup" });

      const onError = (error: Error) => {
        if (!this.isCurrent(lifetime, current)) {
          return;
        }

        this.ctx.emit("changestream:error", { error });

        if (this.isCurrent(lifetime, current)) {
          this.handleError(lifetime, current, error);
        }
      };

      // The driver also closes a cursor to resume the stream with another one. If the server ends the
      // stream, for example because the collection was dropped, this event is the only sign.
      const onClose = () => {
        if (!this.isCurrent(lifetime, current)) {
          return;
        }

        this.pendingNotifications.setChangeStreamActive(false);
        lifetime.cancelReconnect?.();
        lifetime.cancelReconnect = this.ctx.clock.setTimer(() => {
          if (stream.closed) {
            onError(new Error("The change stream ended"));
          }
        }, RESUME_TIMEOUT);
      };

      // `watch()` sends nothing yet. The driver reports a token with each answer of the server.
      const onToken = () => {
        lifetime.attempts = 0;

        if (this.isCurrent(lifetime, current)) {
          this.pendingNotifications.setChangeStreamActive(true);
        }
      };

      const onChange = (change: ChangeStreamDocument) => {
        if (this.isCurrent(lifetime, current)) {
          this.handleEvent(change);
        }
      };

      const detach = () => {
        stream.removeListener("change", onChange);
        stream.removeListener("resumeTokenChanged", onToken);
        stream.removeListener("close", onClose);
      };

      // The error listener stays, because the driver can still report an error after the close.
      const closeStream = async () => {
        try {
          detach();
        } finally {
          await stream.close();
        }
      };

      let closing: Promise<void> | undefined;

      const current: StreamCursor = {
        connected: false,
        close: async () => {
          closing ??= closeStream();
          // Nothing can use the cursor any more, so an error does not matter.
          await Promise.allSettled([closing]);
        },
      };

      cursor = current;

      lifetime.cursor = cursor;

      // The change listener starts the stream, so the error listener comes first.
      stream.on("error", onError);
      stream.on("resumeTokenChanged", onToken);
      stream.on("close", onClose);
      stream.on("change", onChange);

      if (!this.isCurrent(lifetime, cursor)) {
        // The driver can call a listener of the application, and that one can stop or restart.
        detach();
        void this.track(cursor.close());

        return;
      }

      cursor.connected = true;
      this.pendingNotifications.setChangeStreamActive(true);
      this.ctx.emit("changestream:connected", undefined);
    } catch (error) {
      if (this.isCurrent(lifetime, cursor)) {
        lifetime.cursor = null;
        this.pendingNotifications.setChangeStreamActive(false);
      }

      if (cursor) {
        void this.track(cursor.close());
      }

      this.ctx.emit("changestream:fallback", { reason: toError(error).message });
    }
  }
  private handleEvent(change: ChangeStreamDocument): void {
    if (!this.ctx.isRunning()) {
      return;
    }

    const document = "fullDocument" in change ? change.fullDocument : undefined;

    // An update brings the current document, and another scheduler can have claimed it already.
    if (document?.["status"] !== JobStatus.PENDING) {
      return;
    }

    const name: unknown = document["name"];
    const nextRunAt: unknown = document["nextRunAt"];

    if (isNonEmptyName(name)) {
      this.pendingNotifications.notifyObservedJob(
        name,
        nextRunAt instanceof Date ? nextRunAt : undefined,
      );
    } else {
      this.pendingNotifications.notifyObservedJob();
    }
  }
  private handleError(lifetime: StreamLifetime, cursor: StreamCursor, error: Error): void {
    if (!this.ctx.isRunning()) {
      return;
    }

    lifetime.attempts += 1;
    lifetime.cursor = null;
    this.pendingNotifications.setChangeStreamActive(false);
    lifetime.cancelReconnect?.();
    void this.track(cursor.close());

    // The driver can call a listener of the application, and that one can stop or restart.
    if (!this.isCurrent(lifetime)) {
      return;
    }

    if (lifetime.attempts > MAX_RECONNECT_ATTEMPTS) {
      this.ctx.emit("changestream:fallback", {
        reason: `Exhausted ${MAX_RECONNECT_ATTEMPTS} reconnection attempts: ${error.message}`,
      });

      return;
    }

    lifetime.cancelReconnect = this.ctx.clock.setTimer(
      () => {
        if (this.ctx.isRunning()) {
          this.open(lifetime);
        }
      },
      2 ** (lifetime.attempts - 1) * 1000,
    );
  }
}
