import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Database, Statement } from "./ports.ts";

class SqliteStatement implements Statement {
  readonly #db: DatabaseSync;
  readonly #sql: string;
  readonly #values: SQLInputValue[];

  constructor(db: DatabaseSync, sql: string, values: SQLInputValue[] = []) {
    this.#db = db;
    this.#sql = sql;
    this.#values = values;
  }
  execute(): unknown[] {
    return this.#db.prepare(this.#sql).all(...this.#values);
  }
  bind(...values: unknown[]): Statement {
    return new SqliteStatement(this.#db, this.#sql, values as SQLInputValue[]);
  }
  async first<T>(): Promise<T | null> {
    return (this.execute()[0] as T | undefined) ?? null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.execute() as T[] };
  }
  async run(): Promise<void> {
    this.execute();
  }
}

export function openSqlite(path: string): { db: Database; close: () => void } {
  const raw = new DatabaseSync(path, { timeout: 5000 });
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const db: Database = {
    prepare: (sql) => new SqliteStatement(raw, sql),
    async batch<T>(statements: Statement[]) {
      // Síncrono do BEGIN ao COMMIT: nenhuma outra consulta deste processo entra no meio.
      raw.exec("BEGIN IMMEDIATE");
      try {
        const output = statements.map((s) => ({ results: (s as SqliteStatement).execute() as T[] }));
        raw.exec("COMMIT");
        return output;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  };
  migrate(raw);
  return { db, close: () => raw.close() };
}

function migrate(raw: DatabaseSync): void {
  const dir = join(import.meta.dirname, "../migrations");
  raw.exec("CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)");
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    raw.exec("BEGIN IMMEDIATE");
    try {
      if (!raw.prepare("SELECT 1 FROM local_migrations WHERE name = ?").get(name)) {
        raw.exec(readFileSync(join(dir, name), "utf8"));
        raw.prepare("INSERT INTO local_migrations (name) VALUES (?)").run(name);
      }
      raw.exec("COMMIT");
    } catch (error) {
      raw.exec("ROLLBACK");
      throw error;
    }
  }
}
