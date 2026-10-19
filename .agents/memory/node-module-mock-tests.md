---
name: node:test module mocking in mobile tests
description: Constraint on exercising real lib modules with native imports under the mobile test runner
---

Real mobile lib modules that import react-native/expo cannot be imported by tests directly (Flow syntax / native modules), and node's `mock.module()` needs `--experimental-test-module-mocks`, which is rejected in NODE_OPTIONS and cannot be passed through the suite's `tsx --test` runner.

**Why:** the flag applies process-wide, so the only way to use module mocking without changing the whole suite's runner is a dedicated child process.
**How to apply:** use a discoverable `*.test.ts` launcher that spawns `node --experimental-test-module-mocks --import tsx --test <file>`, stripping `NODE_TEST*` env vars (else node:test detects a recursive run and skips files). The mocked cases may live in a helper or an env-gated branch of the launcher. Assert the child output contains each expected named test, not merely a zero exit or nonzero pass count, so deleted or undiscovered cases cannot make the wrapper pass vacuously. No top-level await — tsx emits CJS; `await import(...)` inside each test instead.

Real React hooks can be exercised this way too by mocking 'react' with a minimal hook runtime; in loader mode (`node --import tsx`, not `tsx --test`) `@/` imports resolve to the same URLs as relative mock.module specifiers, so mocks apply and no esbuild bundle mode / react-native Flow crash occurs.
