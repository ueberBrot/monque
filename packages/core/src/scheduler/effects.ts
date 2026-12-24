import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Fiber from "effect/Fiber";
import * as Random from "effect/Random";

import type { MonqueClock, MonqueOptions } from "./types.js";

const MAX_TIMER_DELAY = 2_147_483_647;

const toNanos = (millis: number): bigint => {
  const whole = Math.floor(millis);

  return BigInt(whole) * 1_000_000n + BigInt(Math.round((millis - whole) * 1_000_000));
};

const toEffectClock = (clock: MonqueClock): Clock.Clock => {
  const currentTimeMillisUnsafe = () => clock.now();
  const currentTimeNanosUnsafe = () => toNanos(clock.now());
  const monotonicTimeNanosUnsafe = () => toNanos(clock.monotonicNow());

  const sleepMillis = (millis: number): Effect.Effect<void> => {
    if (millis <= 0) {
      return Effect.yieldNow;
    }

    if (!Number.isFinite(millis)) {
      return Effect.never;
    }

    const delay = Math.min(millis, MAX_TIMER_DELAY);

    const timer: Effect.Effect<void> = Effect.callback((resume) => {
      const cancel = clock.setTimer(() => {
        resume(Effect.void);
      }, delay);

      return Effect.sync(cancel);
    });

    return millis > delay ? timer.pipe(Effect.andThen(sleepMillis(millis - delay))) : timer;
  };

  return {
    currentTimeMillisUnsafe,
    currentTimeNanosUnsafe,
    monotonicTimeNanosUnsafe,
    currentTimeMillis: Effect.sync(currentTimeMillisUnsafe),
    currentTimeNanos: Effect.sync(currentTimeNanosUnsafe),
    monotonicTimeNanos: Effect.sync(monotonicTimeNanosUnsafe),
    sleep: (duration) => sleepMillis(Duration.toMillis(duration)),
  };
};

const toEffectRandom = (random: () => number): Random.Random => ({
  nextDoubleUnsafe: random,
  nextIntUnsafe: () =>
    Math.floor(random() * (Number.MAX_SAFE_INTEGER - Number.MIN_SAFE_INTEGER + 1)) +
    Number.MIN_SAFE_INTEGER,
});

/** Effect's own clock and random stay in place for a setting that is not given. */
export const timeAndRandomServices = ({
  clock,
  random,
}: Pick<MonqueOptions, "clock" | "random">): Context.Context<never> => {
  let services = Context.empty();

  if (clock) {
    services = Context.add(services, Clock.Clock, toEffectClock(clock));
  }

  if (random) {
    services = Context.add(services, Random.Random, toEffectRandom(random));
  }

  return services;
};

export const attempt = <A>(operation: () => A): Effect.Effect<A, unknown> =>
  Effect.try({ try: operation, catch: (error) => error });

export const fromPromise = <A>(operation: () => PromiseLike<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({
    try: async () => await Promise.resolve(operation()),
    catch: (error) => error,
  });

export const observeTimerFailure = <A, E>(fiber: Fiber.Fiber<A, E>): Fiber.Fiber<A, E> => {
  fiber.addObserver((exit) => {
    if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
      throw Cause.squash(exit.cause);
    }
  });

  return fiber;
};

export const observeBackgroundFailure = <A, E>(fiber: Fiber.Fiber<A, E>): Fiber.Fiber<A, E> => {
  fiber.addObserver((exit) => {
    if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- Preserve the original rejected value when reporting detached Effect failures to native observers.
      void Promise.reject(Cause.squash(exit.cause));
    }
  });

  return fiber;
};
