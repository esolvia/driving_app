// Exports development only. Does not obtain or modify a production connection.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(root, "artifacts/api-server/package.json"));
const { Client } = require("pg");
const out = path.join(root, "generated-artifacts/github-export/repository/recovery/database");
await fs.mkdir(out, { recursive: true });
const client = new Client({ connectionString: process.env.DATABASE_URL });
const quoteId = (v) => '"' + v.replaceAll('"', '""') + '"';
const literal = (v) => "'" + v.replaceAll("'", "''") + "'";
const sensitive = /password|secret|token|credential|otp_code|verification_code|refresh_token|access_token/i;
const inventory = [];
try {
  await client.connect();
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const { rows: snapshots } = await client.query("SELECT pg_export_snapshot() AS snapshot");
  const schemaPath = path.join(out, "development-schema.sql");
  for (const [section, destination] of [
    ["pre-data", schemaPath],
    ["post-data", path.join(out, "development-constraints.sql")],
  ]) {
    const dump = spawnSync("pg_dump", [
      "--dbname=" + process.env.DATABASE_URL,
      "--schema-only", "--no-owner", "--no-acl", "--section=" + section,
      "--snapshot=" + snapshots[0].snapshot, "--file=" + destination,
    ], { env: process.env, encoding: "utf8" });
    if (dump.status !== 0) throw new Error("Development schema dump failed; no connection details logged");
  }
  const tables = await client.query(`
    SELECT n.nspname AS schema, c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind='r' AND n.nspname NOT IN ('pg_catalog','information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
    ORDER BY n.nspname,c.relname
  `);
  let sql = "-- DEVELOPMENT data, same repeatable-read snapshot as schema.\n";
  sql += "-- Authentication credentials/tokens are intentionally invalidated in this export.\n";
  sql += "BEGIN;\nSET standard_conforming_strings = on;\n";
  for (const table of tables.rows) {
    const qualified = quoteId(table.schema) + "." + quoteId(table.name);
    const cols = await client.query(`
      SELECT column_name, is_nullable, data_type, udt_name
      FROM information_schema.columns
      WHERE table_schema=$1 AND table_name=$2 AND is_generated='NEVER'
      ORDER BY ordinal_position
    `, [table.schema, table.name]);
    if (!cols.rows.length) continue;
    const names = cols.rows.map(c => quoteId(c.column_name)).join(",");
    const { rows } = await client.query(`SELECT ${names} FROM ${qualified}`);
    const redactedColumns = cols.rows.filter(c => sensitive.test(c.column_name));
    for (const [i, row] of rows.entries()) {
      for (const col of redactedColumns) {
        if (row[col.column_name] === null) continue;
        if (col.is_nullable === "YES") row[col.column_name] = null;
        else if (["text", "character varying", "character"].includes(col.data_type)) {
          row[col.column_name] = "redacted-" + crypto.createHash("sha256").update(qualified + col.column_name + i).digest("hex").slice(0, 24);
        } else {
          throw new Error(`Cannot safely export required credential field in ${qualified}`);
        }
      }
    }
    if (rows.length) {
      sql += `INSERT INTO ${qualified} (${names}) OVERRIDING SYSTEM VALUE SELECT ${names} FROM json_populate_recordset(NULL::${qualified},${literal(JSON.stringify(rows))});\n`;
    }
    inventory.push({ schema: table.schema, table: table.name, rows: rows.length, redactedColumns: redactedColumns.map(c => c.column_name) });
  }
  const seqs = await client.query(`
    SELECT sequence_schema,sequence_name FROM information_schema.sequences
    WHERE sequence_schema NOT IN ('pg_catalog','information_schema')
  `);
  for (const seq of seqs.rows) {
    const name = quoteId(seq.sequence_schema) + "." + quoteId(seq.sequence_name);
    const { rows } = await client.query(`SELECT last_value::text,is_called FROM ${name}`);
    if (!/^-?\d+$/.test(rows[0].last_value)) throw Error("Invalid sequence value");
    sql += `SELECT pg_catalog.setval(${literal(name)},${rows[0].last_value},${rows[0].is_called});\n`;
  }
  sql += "COMMIT;\n";
  await fs.writeFile(path.join(out, "development-data.sql"), sql);
  await fs.writeFile(path.join(out, "inventory.json"), JSON.stringify(inventory, null, 2));
  await client.query("COMMIT");
  console.log(JSON.stringify({ tables: inventory.length, rows: inventory.reduce((n,t)=>n+t.rows,0), database: "development", credentialColumnsRedacted: inventory.reduce((n,t)=>n+t.redactedColumns.length,0) }));
} finally {
  await client.end();
}
