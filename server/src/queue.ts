import { PgBoss } from "pg-boss";
import { connectionString } from "./db.ts";

// pg-boss keeps its own tables in this schema rather than in `public`. Not
// exported: the one reader is the constructor below.
const PGBOSS_SCHEMA = "pgboss";

/**
 * The app's job queue. `boss.start()` creates pg-boss's schema if it is absent
 * and then starts its maintenance and polling, so it has to run once at boot
 * before anything sends or works a job.
 */
export const boss = new PgBoss({ connectionString, schema: PGBOSS_SCHEMA });

// Without a listener an 'error' event reaches no one and Node treats it as
// unhandled. What arrives here is pg-boss's own fault rather than a job's: a
// job's rejection is stored in its row and emits nothing.
boss.on("error", (err) => {
  console.error("[queue]", err);
});
