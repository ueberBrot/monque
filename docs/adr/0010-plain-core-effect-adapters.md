# ADR-0010: Plain Core, Effect Adapters

Keep `@monque/core` and `@monque/management` free of Effect. Wrap their public API
in separate Effect packages.

Core used Effect internally from 1.17 to 1.22. In clean installations, 1.22.0 took
88 MB more disk space than 1.16.1 and about 90 ms longer to import, even in apps
that never used Effect.

From 2.0, core owns its shutdown and cancellation code. Each Effect feature must work
through core's plain adapter contract.
