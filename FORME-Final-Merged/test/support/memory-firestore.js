// Test double for the Firestore operations used by FORME. Nothing leaves this process.
class DocumentRef {
  constructor(database, collection, id) {
    this.database = database;
    this.collectionName = collection;
    this.id = String(id);
    this.path = collection + "/" + this.id;
  }

  async get() {
    return this.database.snapshot(this, this.database.records);
  }

  async set(value) { this.database.seed(this.collectionName, this.id, value); }
  async delete() { return this.database.runTransaction(t => { t.delete(this); }); }
  async update(value) { return this.database.runTransaction(t => { t.update(this, value); }); }
  async create(value) { return this.database.runTransaction(t => { t.create(this, value); }); }
}

class Query {
  constructor(database, name, options = {}) {
    this.database = database;
    this.name = name;
    this.options = options;
  }

  doc(id) {
    return new DocumentRef(this.database, this.name, id);
  }

  where(field, operator, value) {
    if (operator !== "==") throw Error("Unsupported test query operator " + operator);
    const filters = [...(this.options.filters || []), [field, value]];
    return new Query(this.database, this.name, { ...this.options, filters });
  }

  orderBy(field, direction = "asc") {
    return new Query(this.database, this.name, { ...this.options, field, direction });
  }

  limit(count) {
    return new Query(this.database, this.name, { ...this.options, count });
  }

  async get() {
    return this.database.snapshot(this, this.database.records);
  }
}

class MemoryFirestore {
  constructor() {
    this.records = new Map();
    this.version = 0;
  }

  collection(name) {
    return new Query(this, name);
  }

  seed(collection, id, value) {
    const path = this.collection(collection).doc(id).path;
    this.records.set(path, { value: structuredClone(value), version: ++this.version });
  }

  value(collection, id) {
    return structuredClone(this.records.get(collection + "/" + id)?.value);
  }

  snapshot(target, records) {
    if (target instanceof DocumentRef) {
      const record = records.get(target.path);
      return {
        id: target.id, ref: target, exists: Boolean(record),
        data: () => structuredClone(record?.value),
        updateTime: record && { seconds: record.version, nanoseconds: 0 },
      };
    }
    const docs = [];
    for (const [path, record] of records) {
      const [collection, id] = path.split("/");
      if (target.name !== collection) continue;
      const { filters = [], field } = target.options;
      if (field && !(field in record.value)) continue;
      if (filters.every(([key, value]) => record.value[key] === value))
        docs.push(this.snapshot(target.doc(id), records));
    }
    const { field, direction, count } = target.options;
    if (field) docs.sort((a, b) => {
      const left = a.data()[field], right = b.data()[field];
      const order = left < right ? -1 : Number(left > right);
      return direction === "desc" ? -order : order;
    });
    const page = docs.slice(0, count ?? docs.length);
    return { docs: page, empty: !page.length, size: page.length };
  }

  batch() {
    const operations = [];
    const batch = {};
    for (const method of ["set", "create", "update", "delete"]) batch[method] = (...args) => { operations.push([method, args]); return batch; };
    batch.commit = () => this.runTransaction(t => { for (const [method,args] of operations) t[method](...args); });
    return batch;
  }
  async runTransaction(action) {
    // A concurrent commit restarts the callback against a fresh snapshot. This
    // deliberately uses a database-wide revision for a small deterministic mock.
    for (let attempt = 0; attempt < 12; attempt++) {
      const startVersion = this.version;
      const before = new Map(this.records), pending = [];
      const tx = {
        get: async (target) => {
          if (pending.length) throw Error("Firestore requires reads before writes");
          return this.snapshot(target, before);
        },
        set: (ref, data) => pending.push({ method: "set", ref, data }),
        create: (ref, data) => pending.push({ method: "create", ref, data }),
        update: (ref, data) => pending.push({ method: "update", ref, data }),
        delete: (ref) => pending.push({ method: "delete", ref }),
      };
      const result = await action(tx);
      if (startVersion !== this.version) continue;
      const after = new Map(before);
      for (const { method, ref, data } of pending) {
        const current = after.get(ref.path);
        if (method === "create" && current) throw Error("Document exists: " + ref.path);
        if (method === "update" && !current) throw Error("Missing document: " + ref.path);
        if (method === "delete") after.delete(ref.path);
        else after.set(ref.path, {
          value: structuredClone(method === "update" ? { ...current.value, ...data } : data),
          version: startVersion + 1,
        });
      }
      this.records = after;
      if (pending.length) this.version++;
      return result;
    }
    throw Error("Too much contention in isolated test");
  }
}

module.exports = { MemoryFirestore };
