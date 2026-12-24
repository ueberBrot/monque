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

  const sleep = (duration: Duration.Duration): Effect.Effect<void> => {
    const millis = Duration.toMillis(duration);

    if (millis <= 0) {
      return Effect.yieldNow;
    }

    const wait: Effect.Effect<void> = Effect.callback((resume) => {
      const cancel = clock.setTimer(
        () => {
          resume(Effect.void);
        },
        Math.min(millis, MAX_TIMER_DELAY),
      );

      return Effect.sync(cancel);
    });

    return millis > MAX_TIMER_DELAY
      ? wait.pipe(
          Effect.andThen(Effect.suspend(() => sleep(Duration.millis(millis - MAX_TIMER_DELAY)))),
        )
      : wait;
  };

  return {
    currentTimeMillisUnsafe,
    currentTimeNanosUnsafe,
    monotonicTimeNanosUnsafe,
    sleep,
    currentTimeMillis: Effect.sync(currentTimeMillisUnsafe),
    currentTimeNanos: Effect.sync(currentTimeNanosUnsafe),
    monotonicTimeNanos: Effect.sync(monotonicTimeNanosUnsafe),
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
