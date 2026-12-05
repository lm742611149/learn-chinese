// 本地测试 / dev_server 用:用 Node 自带的 SQLite 模拟 Cloudflare D1 的接口(prepare/bind/first/all/run/batch)
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export function d1(file = ":memory:") {
  const db = new DatabaseSync(file);
  const schema = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "../../migrations/db_0001_docs.sql"), "utf8");
  db.exec(schema);
  class Stmt {
    constructor(sql, args) { this.sql = sql; this.args = args || []; }
    bind(...a) { return new Stmt(this.sql, a); }
    async first() { return db.prepare(this.sql).get(...this.args) ?? null; }
    async all() { return { results: db.prepare(this.sql).all(...this.args) }; }
    async run() { return { meta: db.prepare(this.sql).run(...this.args) }; }
    _run() { db.prepare(this.sql).run(...this.args); }
  }
  return {
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) {
      db.exec("BEGIN");
      try { for (const s of stmts) s._run(); db.exec("COMMIT"); }
      catch (e) { db.exec("ROLLBACK"); throw e; }
      return [];
    },
    raw: db,
  };
}
