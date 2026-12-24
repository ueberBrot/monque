# ADR-0010: Plain Core, Effect Adapters

Keep `@monque/core` and `@monque/management` free of Effect. Wrap their public API
in separate Effect packages.

Core used Effect internally from 1.17 to 1.22. Every user installed 88 MB more and
waited about 90 ms longer for the import, even if they never used Effect.

From 2.0, core owns its shutdown and cancellation code. Each Effect feature must work
through core's plain adapter contract.
