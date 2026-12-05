-- readmandarin-db(binding DB):Firestore 搬过来的文档存储,见 functions/_db/store.js
-- 部署:npx wrangler d1 execute readmandarin-db --remote --file migrations/db_0001_docs.sql
CREATE TABLE IF NOT EXISTS docs (
  path TEXT PRIMARY KEY,           -- "classes/abc"、"inbox/<uid>/items/<nid>"
  coll TEXT NOT NULL,              -- 去掉最后一段:"classes"、"inbox/<uid>/items"
  data TEXT NOT NULL,              -- JSON;时间戳 {"__ts": 毫秒}
  v INTEGER NOT NULL               -- 最后写入时间(毫秒),乐观锁用
);
CREATE INDEX IF NOT EXISTS docs_coll ON docs(coll);
CREATE INDEX IF NOT EXISTS docs_teacher ON docs(coll, json_extract(data, '$.teacherId'));
CREATE INDEX IF NOT EXISTS docs_student ON docs(coll, json_extract(data, '$.studentId'));
CREATE INDEX IF NOT EXISTS docs_thr_t ON docs(coll, json_extract(data, '$.t'));
CREATE INDEX IF NOT EXISTS docs_thr_s ON docs(coll, json_extract(data, '$.s'));
CREATE INDEX IF NOT EXISTS docs_at ON docs(coll, json_extract(data, '$.at.__ts'));
-- 每个集合的版本号:客户端轮询先比它,没变就不重查
CREATE TABLE IF NOT EXISTS colv (coll TEXT PRIMARY KEY, v INTEGER NOT NULL);
-- 乐观锁:版本对不上时插入 0 违反 CHECK,整批回滚
CREATE TABLE IF NOT EXISTS g (x INTEGER NOT NULL CHECK (x = 1));
