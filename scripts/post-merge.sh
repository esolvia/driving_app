#!/bin/bash
set -e
pnpm install --no-frozen-lockfile
pnpm --filter db push
pnpm exec tsc --build
pnpm exec tsc -p lib/db/tsconfig.json --noEmit
pnpm exec tsc -p lib/api-zod/tsconfig.json --noEmit
pnpm exec tsc -p lib/integrations-openai-ai-server/tsconfig.json --noEmit
pnpm --filter @workspace/api-server run build
pnpm --filter @workspace/api-server run typecheck
