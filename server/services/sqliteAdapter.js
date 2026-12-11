/**
 * Cross-platform SQLite Adapter
 * Uses Node's built-in `node:sqlite` (DatabaseSync) when available (Node 22.5+ / Node 24)
 * so Windows/Linux deployments require zero native C++ `node-gyp` rebuilds,
 * and falls back to `sqlite3` package on older Node runtimes.
 */

let BuiltinDatabaseSync = null;
try {
  BuiltinDatabaseSync = require('node:sqlite').DatabaseSync;
} catch {
  BuiltinDatabaseSync = null;
}

function openDatabase(dbPath) {
  if (BuiltinDatabaseSync) {
    const nativeDb = new BuiltinDatabaseSync(dbPath);
    return Promise.resolve({
      run(sql, params = []) {
        const stmt = nativeDb.prepare(sql);
        const info = stmt.run(...params);
        return Promise.resolve({
          lastID: Number(info.lastInsertRowid || 0),
          changes: Number(info.changes || 0)
        });
      },
      all(sql, params = []) {
        const stmt = nativeDb.prepare(sql);
        return Promise.resolve(stmt.all(...params) || []);
      },
      get(sql, params = []) {
        const stmt = nativeDb.prepare(sql);
        return Promise.resolve(stmt.get(...params) || null);
      },
      close() {
        try { nativeDb.close(); } catch {}
        return Promise.resolve();
      }
    });
  }

  const sqlite3 = require('sqlite3');
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, (err) => {
      if (err) return reject(err);
      resolve({
        run(sql, params = []) {
          return new Promise((res, rej) => {
            db.run(sql, params, function (runErr) {
              if (runErr) rej(runErr);
              else res({ lastID: this.lastID, changes: this.changes });
            });
          });
        },
        all(sql, params = []) {
          return new Promise((res, rej) => {
            db.all(sql, params, (allErr, rows) => {
              if (allErr) rej(allErr);
              else res(rows || []);
            });
          });
        },
        get(sql, params = []) {
          return new Promise((res, rej) => {
            db.get(sql, params, (getErr, row) => {
              if (getErr) rej(getErr);
              else res(row || null);
            });
          });
        },
        close() {
          return new Promise((res) => db.close(() => res()));
        }
      });
    });
  });
}

module.exports = { openDatabase };
