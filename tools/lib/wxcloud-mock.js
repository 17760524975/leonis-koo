/* 本地假 wx-server-sdk —— 让云函数能在 Node 里真跑一遍
 *
 * 背景：本周榜连续几版「跑完还是空的」，只靠「读源码断言正则」验不出来
 * （v0.119 那个 `doc().get()` 不抛错、当文档存在的坑，源码看着完全合理）。
 * 这个桩把云函数真正 require 进来，用内存表替掉云数据库，跑完整链路：
 *   login → sync（带 weekEvents）→ rank(2)
 * 它只实现云函数用到的子集，但语义按官方文档来（尤其是「查不到不抛错」）：
 *
 *   collection(name).doc(id).get()      → 不存在时 { data: null }（不抛错）
 *   collection(name).doc(id).set({data}) → upsert
 *   collection(name).doc(id).update({data}) → 不存在时 stats.updated = 0（不新建）
 *   collection(name).add({data})        → 自动 _id
 *   where(cond).get()/count()/remove()/update({data})
 *   orderBy(field, 'desc'|'asc').limit(n)
 *   command: gt gte lt lte eq neq in and or inc remove
 *
 * 用法：
 *   const { sdk, store } = require('./lib/wxcloud-mock').create();
 *   const fn = loadWithMock(fnPath, sdk);
 */
'use strict';

const OP = '__mock_op__';

function op(kind, v) { const o = {}; o[OP] = kind; o.v = v; return o; }

const command = {
  gt: (v) => op('gt', v),
  gte: (v) => op('gte', v),
  lt: (v) => op('lt', v),
  lte: (v) => op('lte', v),
  eq: (v) => op('eq', v),
  neq: (v) => op('neq', v),
  in: (v) => op('in', v),
  nin: (v) => op('nin', v),
  inc: (v) => op('inc', v),
  remove: () => op('remove'),
  and: (v) => op('and', v),
  or: (v) => op('or', v),
  exists: (v) => op('exists', v),
  expr: (v) => op('expr', v)
};

function isOp(x) {
  return !!(x && typeof x === 'object' && Object.prototype.hasOwnProperty.call(x, OP));
}

function matchOne(actual, cond) {
  if (!isOp(cond)) {
    /* 数组条件 = 相等？云数据库里对象/数组是整体相等，这里按深比较处理 */
    if (cond && typeof cond === 'object') return JSON.stringify(actual) === JSON.stringify(cond);
    return actual === cond;
  }
  switch (cond[OP]) {
    case 'gt': return actual != null && actual > cond.v;
    case 'gte': return actual != null && actual >= cond.v;
    case 'lt': return actual != null && actual < cond.v;
    case 'lte': return actual != null && actual <= cond.v;
    case 'eq': return JSON.stringify(actual) === JSON.stringify(cond.v);
    case 'neq': return JSON.stringify(actual) !== JSON.stringify(cond.v);
    case 'in': return Array.isArray(cond.v) && cond.v.indexOf(actual) >= 0;
    case 'nin': return Array.isArray(cond.v) && cond.v.indexOf(actual) < 0;
    case 'exists': return (actual !== undefined && actual !== null) === !!cond.v;
    case 'and': return (cond.v || []).every((c) => matchOne(actual, c));
    case 'or': return (cond.v || []).some((c) => matchOne(actual, c));
    default: return actual === cond.v;
  }
}

function matchDoc(doc, cond) {
  if (!cond) return true;
  const keys = Object.keys(cond);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === '_id') { if (!matchOne(doc._id, cond[k])) return false; continue; }
    if (!matchOne(doc[k], cond[k])) return false;
  }
  return true;
}

function applyUpdate(doc, data) {
  Object.keys(data).forEach((k) => {
    const v = data[k];
    if (isOp(v) && v[OP] === 'inc') { doc[k] = (doc[k] | 0) + (v.v | 0); return; }
    if (isOp(v) && v[OP] === 'remove') { delete doc[k]; return; }
    doc[k] = v;
  });
}

function makeStore() {
  return Object.create(null);      // name -> Map(_id -> doc)
}

function create(seed) {
  const store = makeStore();
  if (seed) {
    Object.keys(seed).forEach((name) => {
      const m = new Map();
      (seed[name] || []).forEach((d) => m.set(d._id, JSON.parse(JSON.stringify(d))));
      store[name] = m;
    });
  }

  function collMap(name) {
    if (!store[name]) store[name] = new Map();
    return store[name];
  }

  /* 查询：先在构造时收集 orderBy/limit，get() 时才结算 —— 与真实 SDK 的链式风格一致 */
  function query(name, cond) {
    const st = { cond: cond || {}, orders: [], lim: 0, skip: 0 };
    const api = {
      where(c) { st.cond = Object.assign({}, st.cond, c || {}); return api; },
      orderBy(field, dir) { st.orders.push([field, dir === 'desc' ? -1 : 1]); return api; },
      limit(n) { st.lim = n | 0; return api; },
      skip(n) { st.skip = n | 0; return api; },
      field() { return api; },
      async get() {
        /* 测试钩子：把查询弄成抛错（模拟索引缺失 / 字段类型 / 权限）。
         * 不能替换 sdk.database() —— 云函数顶层 `const db = cloud.database()` 已存住对象，
         * 必须在 query 内部下手，这里才拿得到 orderBy 这些条件。 */
        if (sdk && sdk.__throwOnQuery && sdk.__throwOnQuery(name, st)) {
          throw new Error('mock: query failed on ' + name);
        }
        const m = collMap(name);
        let rows = [];
        m.forEach((d) => { if (matchDoc(d, st.cond)) rows.push(d); });
        st.orders.forEach(([f, dir]) => {
          rows.sort((a, b) => {
            const x = a[f], y = b[f];
            if (x === y) return 0;
            if (x == null) return 1;          // null/undefined 排最后
            if (y == null) return -1;
            return (x < y ? -1 : 1) * dir;
          });
        });
        if (st.skip) rows = rows.slice(st.skip);
        if (st.lim) rows = rows.slice(0, st.lim);
        return { data: JSON.parse(JSON.stringify(rows)) };
      },
      async count() {
        if (sdk && sdk.__throwOnQuery && sdk.__throwOnQuery(name, st)) {
          throw new Error('mock: query failed on ' + name);
        }
        const m = collMap(name);
        let n = 0;
        m.forEach((d) => { if (matchDoc(d, st.cond)) n++; });
        return { total: n };
      },
      async remove() {
        const m = collMap(name);
        let n = 0;
        [...m.keys()].forEach((id) => { if (matchDoc(m.get(id), st.cond)) { m.delete(id); n++; } });
        return { stats: { removed: n } };
      },
      async update(payload) {
        const m = collMap(name);
        let n = 0;
        m.forEach((d) => { if (matchDoc(d, st.cond)) { applyUpdate(d, (payload && payload.data) || {}); n++; } });
        return { stats: { updated: n } };
      }
    };
    return api;
  }

  function collection(name) {
    const api = query(name, {});
    api.doc = function (id) {
      return {
        async get() {
          const d = collMap(name).get(id);
          /* 官方行为：文档不存在**不抛错**，返回 data 为 null ——
           * v0.119 那个 bug 就是踩在这一点上 */
          return { data: d ? JSON.parse(JSON.stringify(d)) : null };
        },
        async set(payload) {
          const data = JSON.parse(JSON.stringify((payload && payload.data) || {}));
          data._id = id;
          collMap(name).set(id, data);
          return { stats: { created: 1, updated: 0 } };
        },
        async update(payload) {
          const d = collMap(name).get(id);
          if (!d) return { stats: { updated: 0 } };     // 不存在 → 改不了，也不新建
          applyUpdate(d, (payload && payload.data) || {});
          return { stats: { updated: 1 } };
        },
        async remove() {
          const ok = collMap(name).delete(id);
          return { stats: { removed: ok ? 1 : 0 } };
        }
      };
    };
    api.add = async function (payload) {
      const data = JSON.parse(JSON.stringify((payload && payload.data) || {}));
      const id = data._id || ('auto_' + Math.random().toString(36).slice(2, 10));
      data._id = id;
      collMap(name).set(id, data);
      return { _id: id };
    };
    return api;
  }

  const db = {
    collection,
    command,
    async createCollection(name) {
      if (store[name]) throw new Error('collection already exists');
      store[name] = new Map();
      return { errMsg: 'createCollection:ok' };
    }
  };

  let openid = 'openid_test_1';
  const sdk = {
    DYNAMIC_CURRENT_ENV: 'mock-env',
    init() {},
    database() { return db; },
    getWXContext() { return { OPENID: openid, APPID: 'wxtest' }; },
    /* 测试用：切换当前玩家 */
    __setOpenid(v) { openid = v; },
    deleteFile: async () => ({ fileList: [] }),
    uploadFile: async () => ({ fileID: '' })
  };

  return { sdk, store, db };
}

/* 用假 sdk 载入云函数（它内部 require('wx-server-sdk')） */
function loadFn(fnPath, sdk) {
  const Module = require('module');
  const orig = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'wx-server-sdk') return sdk;
    return orig.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve(fnPath)];
    const m = require(fnPath);
    return m;
  } finally {
    Module._load = orig;
  }
}

module.exports = { create, loadFn, command, matchDoc };
