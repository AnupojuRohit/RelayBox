# Contributing

RelayBox is a TypeScript workspace repository. Keep changes scoped to the relevant workspace and preserve the modular-monolith architecture.

## Local workflow

1. Use Node.js 22, matching the CI workflow.
2. Install dependencies with npm ci.
3. Copy .env.example to .env and point DATABASE_URL to the local PostgreSQL service. Do not commit .env or local receiver data.
4. Start PostgreSQL with npm run db:up, generate Prisma Client with npm run prisma:generate, then apply migrations with npm run prisma:migrate:deploy.
5. For API tests, use a dedicated database whose name ends in _test. Never point the test suite at data that must be preserved.
6. Run npm test, npm run typecheck, and npm run build before proposing a change.

## Change expectations

- Add or update tests for behavior changes and keep API documentation/OpenAPI aligned with routes and schemas.
- Do not include secrets, real customer payloads, receiver data, generated builds, or node_modules in a change.
- Do not run database reset commands or delete Docker volumes as routine troubleshooting.
- Describe validation results accurately, including failures and warnings.
- There is no LICENSE file. External contributions and reuse terms are not established until the project owner selects a license.
