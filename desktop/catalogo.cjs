const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs/promises');

class Catalogo {
  constructor(root) {
    this.db = new DatabaseSync(path.join(root,'fotiva.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT);
      CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,root TEXT,hash TEXT,size INTEGER,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS by_hash ON media(root,hash,size);
      CREATE INDEX IF NOT EXISTS by_size ON media(root,size);`);
    this.insert = this.db.prepare('INSERT INTO media VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET root=excluded.root,hash=excluded.hash,size=excluded.size,data=excluded.data');
    this.readConfig = this.db.prepare('SELECT value FROM config WHERE key=?');
    this.writeConfig = this.db.prepare('INSERT OR REPLACE INTO config VALUES(?,?)');
    this.byId = this.db.prepare('SELECT data FROM media WHERE id=?');
    this.byHash = this.db.prepare('SELECT data FROM media WHERE root=? AND hash=? AND size=?');
    this.bySize = this.db.prepare('SELECT 1 FROM media WHERE root=? AND size=? LIMIT 1');
    this.readAll = this.db.prepare('SELECT data FROM media ORDER BY rowid DESC');
  }
  get(key) { return this.readConfig.get(key)?.value; }
  set(key,value) { this.writeConfig.run(key,value); }
  put(item) { this.insert.run(item.id,item.root,item.hash,item.size,JSON.stringify(item)); }
  find(id) {
    const row = this.byId.get(id);
    return row && JSON.parse(row.data);
  }
  matches(root,{hash,size}) {
    return this.byHash.all(root,hash,size).map(r=>JSON.parse(r.data));
  }
  hasSize(root,size) { return this.bySize.get(root,size); }
  all() { return this.readAll.all().map(r=>JSON.parse(r.data)); }
  async migrate(root,destination) {
    if (this.get('destination')) return;
    const old = await fs.readFile(path.join(root,'biblioteca.json'),'utf8').catch(e=>{
      if (e.code!=='ENOENT') throw e;
    });
    const data = old ? JSON.parse(old) : {version:1,index:[],destination};
    if (data.version!==1 || !Array.isArray(data.index)) throw new Error('Biblioteca anterior incompatible');
    this.db.exec('BEGIN');
    try {
      for (const item of data.index.reverse()) this.put(item);
      this.set('destination',data.destination);
      this.db.exec('COMMIT');
    } catch(e) { this.db.exec('ROLLBACK'); throw e; }
  }
}
module.exports = { Catalogo };
