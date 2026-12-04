#!/bin/bash
set -e
pnpm install --frozen-lockfile --prefer-offline
pnpm --filter @workspace/api-spec run codegen
pnpm run typecheck:libs
pnpm --filter @workspace/db run push
