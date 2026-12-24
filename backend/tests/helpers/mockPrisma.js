import crypto from 'node:crypto';

function matchWhere(item, where = {}) {
  for (const [key, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    if (key === 'room' && typeof cond === 'object') {
      if (!item.room || !matchWhere(item.room, cond)) return false;
      continue;
    }
    const val = item[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('in' in cond) {
        if (!cond.in.includes(val)) return false;
      } else if ('has' in cond) {
        if (!Array.isArray(val) || !val.includes(cond.has)) return false;
      }
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function applySelect(row, select) {
  if (!row || !select) return row ? { ...row } : null;
  const out = {};
  for (const [k, v] of Object.entries(select)) {
    if (v) out[k] = row[k];
  }
  return out;
}

function compareOrderValues(aVal, bVal) {
  if (aVal === bVal) return 0;
  if (aVal === null || aVal === undefined) return -1;
  if (bVal === null || bVal === undefined) return 1;
  if (aVal instanceof Date || bVal instanceof Date) {
    const aMs = aVal instanceof Date ? aVal.getTime() : Date.parse(aVal);
    const bMs = bVal instanceof Date ? bVal.getTime() : Date.parse(bVal);
    return aMs - bMs;
  }
  if (typeof aVal === 'number' && typeof bVal === 'number') {
    return aVal - bVal;
  }
  return String(aVal) < String(bVal) ? -1 : 1;
}

function sortByOrderBy(rows, orderBy) {
  const rules = (Array.isArray(orderBy) ? orderBy : [orderBy]).filter(Boolean);
  if (rules.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const rule of rules) {
      for (const [field, dir] of Object.entries(rule)) {
        const cmp = compareOrderValues(a[field], b[field]);
        if (cmp !== 0) {
          return dir === 'desc' ? -cmp : cmp;
        }
      }
    }
    return 0;
  });
}

export function createMockPrisma() {
  const store = {
    admins: [],
    students: [],
    workers: [],
    rooms: [],
    issues: [],
    escalationConfigs: [],
  };

  function hydrateIssue(issue, include) {
    if (!issue) return null;
    const copy = { ...issue };
    if (!include) return copy;

    if (include.room) {
      const room = store.rooms.find((r) => r.id === issue.room_id) || null;
      if (room && typeof include.room === 'object' && include.room.include?.admin) {
        const admin = store.admins.find((a) => a.id === room.admin_id) || null;
        const escalation_config = admin
          ? store.escalationConfigs.find((c) => c.admin_id === admin.id) || null
          : null;
        copy.room = { ...room, admin: admin ? { ...admin, escalation_config } : null };
      } else {
        copy.room = room ? { ...room } : null;
      }
    }

    if (include.worker) {
      const worker = issue.worker_id
        ? store.workers.find((w) => w.id === issue.worker_id) || null
        : null;
      copy.worker =
        worker && include.worker.select
          ? applySelect(worker, include.worker.select)
          : worker
            ? { ...worker }
            : null;
    }

    if (include.student) {
      const student = store.students.find((s) => s.id === issue.student_id) || null;
      copy.student =
        student && include.student.select
          ? applySelect(student, include.student.select)
          : student
            ? { ...student }
            : null;
    }

    return copy;
  }

  const db = {
    _store: store,
    $queryRaw: async () => [{ '?column?': 1 }],
    $transaction: async (fn) => fn(db),

    admin: {
      findMany: async ({ select, orderBy, skip = 0, take } = {}) => {
        const ordered = orderBy
          ? sortByOrderBy(store.admins, orderBy)
          : store.admins;
        const sliced =
          take !== undefined ? ordered.slice(skip, skip + take) : ordered;
        return sliced.map((a) => applySelect(a, select));
      },
      findUnique: async ({ where }) =>
        store.admins.find((a) => a.id === where.id || a.secret_code === where.secret_code) || null,
      create: async ({ data }) => {
        const row = { id: data.id || crypto.randomUUID(), ...data };
        store.admins.push(row);
        return { ...row };
      },
    },

    student: {
      findUnique: async ({ where, select }) => {
        const found =
          store.students.find((s) => s.id === where.id || s.email === where.email) || null;
        return applySelect(found, select);
      },
      create: async ({ data }) => {
        if (store.students.some((s) => s.email === data.email)) {
          const err = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const row = { id: data.id || crypto.randomUUID(), roll_no: 0, ...data };
        store.students.push(row);
        return { ...row };
      },
    },

    worker: {
      count: async ({ where } = {}) =>
        store.workers.filter((w) => matchWhere(w, where)).length,
      findMany: async ({ where, select } = {}) =>
        store.workers
          .filter((w) => matchWhere(w, where))
          .map((w) => applySelect(w, select)),
      findUnique: async ({ where, select }) => {
        const found =
          store.workers.find((w) => w.id === where.id || w.email === where.email) || null;
        return applySelect(found, select);
      },
      create: async ({ data, select }) => {
        const row = { id: data.id || crypto.randomUUID(), role: null, ...data };
        store.workers.push(row);
        return applySelect(row, select);
      },
      update: async ({ where, data, select }) => {
        const idx = store.workers.findIndex((w) => w.id === where.id);
        if (idx === -1) return null;
        store.workers[idx] = { ...store.workers[idx], ...data };
        return applySelect(store.workers[idx], select);
      },
      delete: async ({ where }) => {
        const idx = store.workers.findIndex((w) => w.id === where.id);
        const [removed] = store.workers.splice(idx, 1);
        // Simulate Prisma onDelete: SetNull on Issue.worker_id
        for (const issue of store.issues) {
          if (issue.worker_id === where.id) {
            issue.worker_id = null;
          }
        }
        return removed;
      },
    },

    room: {
      count: async ({ where } = {}) =>
        store.rooms.filter((r) => matchWhere(r, where)).length,
      findMany: async ({ where, skip = 0, take, select } = {}) => {
        const filtered = store.rooms.filter((r) => matchWhere(r, where));
        const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered;
        return sliced.map((r) => applySelect(r, select));
      },
      findUnique: async ({ where, include }) => {
        const room = store.rooms.find((r) => r.id === where.id) || null;
        if (!room) return null;
        const copy = { ...room };
        if (include?.admin) {
          const admin = store.admins.find((a) => a.id === room.admin_id) || null;
          const escalation_config = admin
            ? store.escalationConfigs.find((c) => c.admin_id === admin.id) || null
            : null;
          copy.admin = admin ? { ...admin, escalation_config } : null;
        }
        return copy;
      },
      create: async ({ data }) => {
        const row = {
          id: data.id || crypto.randomUUID(),
          worker_id: [],
          room_no: null,
          building_type: null,
          ...data,
        };
        store.rooms.push(row);
        return { ...row };
      },
      update: async ({ where, data }) => {
        const idx = store.rooms.findIndex((r) => r.id === where.id);
        if (idx === -1) return null;
        store.rooms[idx] = { ...store.rooms[idx], ...data };
        return { ...store.rooms[idx] };
      },
      delete: async ({ where }) => {
        const idx = store.rooms.findIndex((r) => r.id === where.id);
        const [removed] = store.rooms.splice(idx, 1);
        return removed;
      },
    },

    issue: {
      count: async ({ where } = {}) =>
        store.issues
          .map((i) => ({ ...i, room: store.rooms.find((r) => r.id === i.room_id) }))
          .filter((i) => matchWhere(i, where)).length,
      findMany: async ({ where, skip = 0, take, orderBy, include, select } = {}) => {
        const filtered = store.issues
          .map((i) => ({ ...i, room: store.rooms.find((r) => r.id === i.room_id) }))
          .filter((i) => matchWhere(i, where));
        const ordered = orderBy ? sortByOrderBy(filtered, orderBy) : filtered;
        const sliced = take !== undefined ? ordered.slice(skip, skip + take) : ordered;
        return sliced.map((i) =>
          select ? applySelect(i, select) : hydrateIssue(i, include)
        );
      },
      findUnique: async ({ where, include, select }) => {
        const issue = store.issues.find((i) => i.id === where.id) || null;
        if (!issue) return null;
        return select ? applySelect(issue, select) : hydrateIssue(issue, include);
      },
      create: async ({ data, include }) => {
        const row = {
          id: data.id || crypto.randomUUID(),
          worker_id: null,
          desc: null,
          status: 'REVIEW',
          student_deleted_at: null,
          worker_deleted_at: null,
          admin_deleted_at: null,
          created_at: new Date(),
          ...data,
        };
        store.issues.push(row);
        return hydrateIssue(row, include);
      },
      update: async ({ where, data, include }) => {
        const idx = store.issues.findIndex((i) => i.id === where.id);
        if (idx === -1) return null;
        store.issues[idx] = { ...store.issues[idx], ...data };
        return hydrateIssue(store.issues[idx], include);
      },
      delete: async ({ where }) => {
        const idx = store.issues.findIndex((i) => i.id === where.id);
        if (idx === -1) {
          const err = new Error('Record not found');
          err.code = 'P2025';
          throw err;
        }
        const [removed] = store.issues.splice(idx, 1);
        return { ...removed };
      },
      updateMany: async ({ where = {}, data = {} }) => {
        let count = 0;
        for (let idx = 0; idx < store.issues.length; idx += 1) {
          const hydrated = {
            ...store.issues[idx],
            room: store.rooms.find((r) => r.id === store.issues[idx].room_id),
          };
          if (matchWhere(hydrated, where)) {
            store.issues[idx] = { ...store.issues[idx], ...data };
            count += 1;
          }
        }
        return { count };
      },
    },

    escalation_config: {
      findUnique: async ({ where }) =>
        store.escalationConfigs.find(
          (c) => c.id === where.id || c.admin_id === where.admin_id
        ) || null,
      upsert: async ({ where, update, create }) => {
        const idx = store.escalationConfigs.findIndex(
          (c) => c.admin_id === where.admin_id
        );
        if (idx !== -1) {
          store.escalationConfigs[idx] = {
            ...store.escalationConfigs[idx],
            ...update,
          };
          return { ...store.escalationConfigs[idx] };
        }
        const row = { id: crypto.randomUUID(), ...create };
        store.escalationConfigs.push(row);
        return { ...row };
      },
    },
  };

  return db;
}
