import { afterAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl }) : null;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

afterAll(async () => {
  await pool?.end();
});

describeWithDatabase("account deletion — PostgreSQL cascade integration", () => {
  it("has no non-cascading foreign keys or missing known ownership constraints", async () => {
    const foreignKeys = await pool!.query(`
      SELECT child.relname AS child_table,
             con.conname AS constraint_name,
             con.confdeltype AS delete_action
        FROM pg_constraint con
        JOIN pg_class child
          ON child.oid = con.conrelid
       WHERE con.contype = 'f'
         AND con.confrelid = TO_REGCLASS('public.rr_users')
    `);

    expect(
      foreignKeys.rows.filter((row) => row.delete_action !== "c"),
    ).toEqual([]);

    const expectedRelationships = await pool!.query(`
      WITH expected(table_name, column_name, required) AS (
        VALUES
          ('rr_enemies', 'user_id', TRUE),
          ('rr_enemies', 'enemy_id', TRUE),
          ('rr_insults', 'sender_id', TRUE),
          ('rr_insults', 'recipient_id', TRUE),
          ('rr_pokes', 'sender_id', FALSE),
          ('rr_pokes', 'recipient_id', FALSE),
          ('rr_companion_profile', 'user_id', FALSE),
          ('rr_companion_memory', 'user_id', FALSE),
          ('rr_quote_friends', 'user_id', FALSE),
          ('rr_trips', 'user_id', FALSE)
      )
      SELECT expected.table_name,
             expected.column_name,
             expected.required,
             child.oid IS NOT NULL AS table_exists,
             COALESCE(
               BOOL_OR(
                 con.confrelid = TO_REGCLASS('public.rr_users')
                 AND con.confdeltype = 'c'
               ),
               FALSE
             ) AS has_delete_cascade
        FROM expected
        LEFT JOIN pg_class child
          ON child.oid = TO_REGCLASS('public.' || expected.table_name)
        LEFT JOIN pg_attribute attribute
          ON attribute.attrelid = child.oid
         AND attribute.attname = expected.column_name
         AND NOT attribute.attisdropped
        LEFT JOIN pg_constraint con
          ON con.conrelid = child.oid
         AND con.contype = 'f'
         AND attribute.attnum = ANY(con.conkey)
       GROUP BY expected.table_name,
                expected.column_name,
                expected.required,
                child.oid
    `);

    expect(
      expectedRelationships.rows.filter(
        (row) =>
          (row.required && !row.table_exists) ||
          (row.table_exists && !row.has_delete_cascade),
      ),
    ).toEqual([]);
  });

  it("cascades a real user deletion while preserving an unrelated user", async () => {
    const client = await pool!.connect();
    const unique = `${process.pid}${Date.now()}`;

    try {
      await client.query("BEGIN");

      const deletedUser = await client.query(
        `INSERT INTO rr_users (name, email, phone, phone_verified)
         VALUES ($1, $2, $3, TRUE)
         RETURNING id`,
        ["Cascade Test", `delete-${unique}@example.test`, `1${unique}`],
      );
      const retainedUser = await client.query(
        `INSERT INTO rr_users (name, email, phone, phone_verified)
         VALUES ($1, $2, $3, TRUE)
         RETURNING id`,
        ["Retained Test", `keep-${unique}@example.test`, `2${unique}`],
      );
      const deletedUserId = deletedUser.rows[0].id as number;
      const retainedUserId = retainedUser.rows[0].id as number;

      await client.query(
        `INSERT INTO rr_enemies (user_id, enemy_id, status)
         VALUES ($1, $2, 'accepted')`,
        [deletedUserId, retainedUserId],
      );
      await client.query(
        `INSERT INTO rr_insults (sender_id, recipient_id, message)
         VALUES ($1, $2, 'cascade test')`,
        [retainedUserId, deletedUserId],
      );
      await client.query(
        "INSERT INTO rr_companion_profile (user_id) VALUES ($1)",
        [deletedUserId],
      );
      await client.query(
        "INSERT INTO rr_companion_memory (user_id) VALUES ($1)",
        [deletedUserId],
      );
      await client.query(
        `INSERT INTO rr_pokes (sender_id, recipient_id, note)
         VALUES ($1, $2, 'cascade test')`,
        [deletedUserId, retainedUserId],
      );

      await client.query("DELETE FROM rr_users WHERE id = $1", [deletedUserId]);

      const remaining = await client.query(
        `SELECT
           (SELECT COUNT(*)::INT FROM rr_users WHERE id = $1) AS users,
           (SELECT COUNT(*)::INT FROM rr_enemies
             WHERE user_id = $1 OR enemy_id = $1) AS enemies,
           (SELECT COUNT(*)::INT FROM rr_insults
             WHERE sender_id = $1 OR recipient_id = $1) AS insults,
           (SELECT COUNT(*)::INT FROM rr_companion_profile
             WHERE user_id = $1) AS companion_profiles,
           (SELECT COUNT(*)::INT FROM rr_companion_memory
             WHERE user_id = $1) AS companion_memories,
           (SELECT COUNT(*)::INT FROM rr_pokes
             WHERE sender_id = $1 OR recipient_id = $1) AS pokes,
           (SELECT COUNT(*)::INT FROM rr_users WHERE id = $2) AS retained_users`,
        [deletedUserId, retainedUserId],
      );

      expect(remaining.rows[0]).toEqual({
        users: 0,
        enemies: 0,
        insults: 0,
        companion_profiles: 0,
        companion_memories: 0,
        pokes: 0,
        retained_users: 1,
      });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});