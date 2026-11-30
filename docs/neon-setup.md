# Neon backend setup (preparation)

This repository uses the existing Next.js app on Vercel. Neon supplies backend services. The local .neon link and all environment files must remain untracked. The intended account/project/branch must be confirmed by an authenticated operator before deployment.

## Initialize and provision

Use Node.js 24. Install the Neon CLI with npm i -g neon@latest. Run neon login and complete browser sign-in. In the repository root, use neon init -y with the operator-provided organization, project, production branch and services postgres,auth,ai-gateway,functions,realtime. Review neon config status and neon config plan before neon deploy. Do not override protected-branch or existing-service settings without review.

The generated neon.ts is a preparation policy. The hello function is only a non-sensitive connectivity fixture. No live service has been provisioned or verified by this change.

## Integration and verification gates

- Postgres: retain the existing node-postgres pool and Vercel attachDatabasePool integration. Use the pooled DATABASE_URL for runtime traffic and a direct connection for migrations, consistent with the installed Neon Postgres skill. Inspect and test the migration on an isolated branch first.
- Auth: retain existing Better Auth accounts, sessions, role checks, signing tokens, MFA and setup protection. Provisioning Managed Neon Auth does not migrate them. Verify the required plugins, identity mapping and authorization before a separate reviewed cutover.
- AI Gateway: server-only NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN. Check availability and credits, and use only a synthetic non-confidential prompt for the first inference test. Never send investor documents or signing evidence by default.
- Functions: the hello function does not read data. Any future data-bearing function must authenticate callers and enforce record-level authorization. Use branch-specific function URLs from the installed SDK.
- Realtime: NEON_REALTIME_SECRET must remain server-only. Seal read-only queries with account-specific authorization, and confirm a controlled test change is visible only to the intended user. Do not expose raw signing tables.
- Existing private file storage, email delivery, stable authentication secret, and protected first-run administrator setup remain required.

After authentication and provisioning, install locked dependencies with npm ci, run npm run build, start the app, and verify actual service calls and the existing signing flow with synthetic fixtures. Report failed and skipped checks separately. Never publish env files, keys, signed test URLs or user data. No agreement dispatch, payment, ownership issuance or production auth migration is authorized by this preparation change.

## Private signing storage

The opt-in `neon` storage driver uses the dedicated private bucket declared in neon.ts, via the Neon branch's S3-compatible HTTPS endpoint. The application retains its ownership and signer access checks; the server alone holds storage credentials. Conditional `If-None-Match: *` writes preserve the winning evidence object without a read/write race.

Production configuration requires STORAGE_DRIVER=neon and the five IQUASH_NEON_STORAGE_* variables in .env.example. Use dedicated branch storage credentials, never the management API key. Confirm the bucket is private and verify upload, read, overwrite rejection, streaming, deletion, and anonymous access denial.

**Cutover limitation:** the Neon driver currently uses server-proxied uploads. Vercel source PDF uploads are capped at 4 MiB; existing Blob/direct-upload and local flows are unchanged. The Blob-specific independent backup job does not cover this driver. Keep the service protected until authorized end-to-end upload/signing/download tests, direct upload requirements, and an independent backup/restore plan have been verified.
