# Copilot on Cloudflare Pages

**Solve** and **Least-cost route** run entirely in the browser. They work with a guest session, zero credits, a static host, or no connection after the game has loaded. The planner minimizes the current robot's action costs and keeps the final procedure call and indentation intact.

**Hint**, **Review**, **Next step** and **Explain** can use live tutoring when configured. Otherwise the local solver offers a next move from the robot's current position. The local solver does not answer free-form questions or review a draft. The question field is kept in memory only.

## Enable live tutoring

Leave live tutoring disabled until the Codeplant game and billing integration have been verified for the deployment. The frontend requires a valid platform launch. The Pages Function uses the bearer session to check the player and available credits with the Codeplant SDK. The browser never submits usage charges.

1. Create a dedicated D1 database for the target environment, or use an existing database allocated to this game. Apply [the migration](../migrations/0001_copilot.sql) using an account with D1 write access. The following commands use an example preview database name.

   ```sh
   npx wrangler d1 create reactor-copilot-preview
   npx wrangler d1 execute reactor-copilot-preview --remote --file=migrations/0001_copilot.sql
   ```

2. In the Pages project's **Settings**, configure the target environment and redeploy with the following bindings and variable. Use separate databases for preview and production so their budgets are independent.

   | Name | Kind | Value |
   | --- | --- | --- |
   | `AI` | Workers AI binding | Access to `@cf/google/gemma-4-26b-a4b-it` |
   | `COPILOT_BUDGET` | D1 binding | Database with the migrated `copilot_calls` table |
   | `COPILOT_DAILY_LIMIT` | Plain text variable | Positive integer allowing that many attempted model calls per UTC day across the database |

3. In a private preview with test credits, check a signed-in Hint and confirm a single usage event on Codeplant. Verify the local modes spend nothing. Verify a zero-credit session and a disabled budget both fall back to the local solver. Set the production limit according to available provider capacity. No limit is assumed when the variable is absent. Live inference stays off.

Removing the limit and redeploying disables live requests. Existing local modes continue to work.

## What the limit covers

The Function rejects oversized bodies above 64,000 bytes and maze snapshots above 52,000 characters. It reads the authenticated player and active, unexpired balances from `https://codeplant.co.za/api/profile/player`. It requires an available balance covering the serialized prompt and schema in UTF-8 bytes, 512 extra tokens of template headroom and up to 1,200 completion tokens. This is a conservative admission estimate. Only the model's reported usage is charged.

A single conditional D1 insert counts the invocation against the daily limit, rejects duplicate request IDs and reserves one in-flight call for the player. Even a provider failure consumes a daily slot. The limit tracks invocation count, not currency. The lock applies to this database. Other games may use the same Codeplant balance and the platform remains authoritative for final settlement.

The Function reports consumption to `https://codeplant.co.za/api/profile/ai-usage` before parsing the generated text. It reuses the same event ID and idempotency key on retries. Usage accounting continues via the Pages context if the client disconnects. Each new Ask gets a fresh ID. Retrying a previously accepted request ID returns local guidance without another inference.

## Operations and privacy

D1 contains a hash of the player ID, a scoped event hash, UTC day, status, finish time, and the usage report while it awaits settlement. The table contains no questions, generated text, session credentials or email addresses. Keep settled event hashes for the required deduplication period. Deleting them also removes replay protection for those IDs.

- A `report` row indicates that the platform has yet to acknowledge usage. The next authenticated tutoring request for that account retries it before allowing more paid work. This depends on Codeplant honoring its documented SDK idempotency fields.
- A persistent `running` row or an `unknown` row requires operator review. Check interrupted executions, provider usage metadata and the platform ledger before releasing the reservation. The account stays on local guidance until that work is reconciled.
- Missing bindings, unverified identity, failed budget checks, network errors and malformed replies all return local guidance. Monitor these cases in Pages logs and test each deployment with the intended accounts.

Run `npm test` on Node 24 for offline coverage. The tests apply the real migration to in-memory SQLite and mock both services. They do not contact Cloudflare or Codeplant.
