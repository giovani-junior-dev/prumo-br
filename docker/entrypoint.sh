#!/bin/sh
set -e

node scripts/schema-banco.mjs
npx prisma db push --skip-generate
npx tsx prisma/seed-base.ts
exec npx next start -p 3000
