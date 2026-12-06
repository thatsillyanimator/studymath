DURR: SQLITE TO NEON POSTGRESQL MIGRATION

WHAT THIS PACKAGE CONTAINS
- server/database.js: PostgreSQL adapter preserving the callback-style database API used by Durr.
- server/index.js: your uploaded server file updated to use PostgreSQL and PostgreSQL-backed sessions.
- scripts/migrate-sqlite-to-postgres.js: copies users, password hashes, messages, avatar_data, and legacy profile_avatars to Neon.
- package.json: adds pg and connect-pg-simple and a migration command.
- .gitignore: keeps secrets, local databases, and dependencies out of Git.

IMPORTANT SAFETY
1. Keep your original server/durr.sqlite file. Do not delete it.
2. Do not commit or upload .env. Your uploaded ZIP contained a .env file; if it contained a real SESSION_SECRET or any database credential and the ZIP was shared outside your own private device/account, rotate that secret/credential.
3. Your Neon database must be empty of users/messages before running the migration. The script checks this and refuses to overwrite existing rows.
4. Existing login sessions are intentionally not copied. Users will need to log in again after the switch.
5. This migration copies the source database as it exists when the script runs. Stop local writes while migrating.

LOCAL MIGRATION STEPS
1. Extract this package over your existing Durr project, replacing the matching files.
2. Make sure the existing server/durr.sqlite is still present.
3. In the project root, run: npm install
4. Set DATABASE_URL in your local .env to the Neon direct (non-pooled) connection string.
   Do not paste the connection string into chat or commit .env.
5. Run: npm run migrate:postgres
6. Confirm the output says migration completed successfully.
7. For local testing, set NODE_ENV=development and run: npm run dev

RENDER
- Keep Render as the web host.
- In Render Environment, DATABASE_URL should be the Neon pooled connection string.
- Keep SESSION_SECRET set to a long random secret. Never share it.
- Set NODE_ENV=production.
- Deploy only after the migration has completed and local tests pass.

ROLLBACK
If anything goes wrong, restore the previous server/database.js, server/index.js, package.json, and package-lock.json from your backup/ Git history and remove DATABASE_URL from Render. The original SQLite database remains untouched.

NOTE
The app's existing user/message schema was reviewed from the supplied project ZIP. The script preserves the existing integer IDs, password hashes, timestamps, message reply IDs, and user avatar blobs.
