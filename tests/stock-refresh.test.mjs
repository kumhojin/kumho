import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
const source = await readFile(new URL('../js/stock-refresh.js', import.meta.url), 'utf8');

const { syncLabel, createSyncStatus } = (() => {
  const ctx = { module: { exports: {} } };
  vm.runInNewContext(source, ctx);
  return ctx.module.exports;
})();
test('Korean time labels and late warning use business hours regardless of browser timezone', () => {
  const info = { last_sync_at: '2026-12-17T01:15:00Z', sync_failed: false };
  const at = (time) => syncLabel(info, Date.parse(time + '+09:00'));
  assert.equal(at('2026-12-17T11:15:00').warning, false);
  assert.match(at('2026-12-17T11:15:01').text, /10:15.*1시간/);
  assert.equal(at('2026-12-17T19:59:59').warning, true);
  assert.equal(at('2026-12-17T20:00:00').warning, false);
  assert.equal(at('2026-12-19T14:00:00').warning, false);
  assert.equal(at('2026-12-20T14:00:00').warning, false);
  assert.equal(at('2026-12-21T07:59:59').warning, false);
  assert.equal(at('2026-12-21T08:00:01').warning, true);
  assert.match(at('2026-12-21T08:00:01').text, /2026-12-17 10:15/);
});
test('failure warns immediately even before the first successful import', () => {
  assert.match(syncLabel({ last_sync_at: null, sync_failed: true }).text, /실패/);
  assert.equal(syncLabel({ last_sync_at: null, sync_failed: false }).warning, false);
  assert.equal(syncLabel(null).warning, true);
});
test('open screen warns even without events, clears after success, and drops outdated account reads', async () => {
  let owner = 'one',
    clock = Date.parse('2026-12-17T02:00:00Z'),
    view,
    resolve;
  let read = async () => ({ last_sync_at: new Date(clock).toISOString(), sync_failed: false });
  const badge = createSyncStatus({
    now: () => clock,
    allowed: () => owner,
    show: (v) => (view = v),
    read: () => read(),
  });
  await badge.refresh();
  assert.equal(view.warning, false);
  clock += 3601000;
  badge.tick();
  assert.equal(view.warning, true);
  await badge.refresh();
  assert.equal(view.warning, false);
  read = () => new Promise((r) => (resolve = r));
  const slow = badge.refresh();
  owner = 'two';
  resolve({ last_sync_at: null, sync_failed: true });
  await slow;
  assert.equal(view, null);
  read = async () => {
    throw new Error('offline');
  };
  await badge.refresh();
  assert.match(view.text, /확인할 수 없습니다/);
  badge.reset();
  assert.equal(view, null);
});

function setup() {
  const context = { module: { exports: {} }, Promise };
  vm.runInNewContext(source, context);
  const state = {
    allowed: true,
    visible: true,
    invalidations: 0,
    refreshes: 0,
    view: 'wh_mat',
    views: [],
    removed: [],
    channels: [],
    timers: new Map(),
    defer: null,
  };
  let next = 0;
  const deps = {
    client: {
      channel(name) {
        const c = {
          name,
          handlers: [],
          on(type, filter, cb) {
            this.handlers.push({ filter, cb });
            return this;
          },
          subscribe(cb) {
            this.status = cb;
            return this;
          },
        };
        state.channels.push(c);
        return c;
      },
      removeChannel(c) {
        state.removed.push(c);
        return Promise.resolve();
      },
    },
    allowed: () => state.allowed,
    visible: () => state.visible,
    invalidate: () => state.invalidations++,
    refresh: async () => {
      state.refreshes++;
      state.views.push(state.view);
      if (state.defer) await state.defer;
    },
    setTimeout(f) {
      assert.equal(this, undefined, 'native timer must be called unbound');
      state.timers.set(++next, f);
      return next;
    },
    clearTimeout(id) {
      assert.equal(this, undefined, 'native timer must be called unbound');
      state.timers.delete(id);
    },
  };
  const controller = context.module.exports.createStockRefresh(deps);
  const tick = async () => {
    const timers = [...state.timers.values()];
    state.timers.clear();
    for (const f of timers) await f();
  };
  return { state, controller, tick, event: () => state.channels.at(-1).handlers[0].cb() };
}
test('only authorized signed-in users subscribe to the revision UPDATE', () => {
  const s = setup();
  s.controller.connect();
  assert.equal(s.state.channels.length, 0);
  s.state.allowed = false;
  s.controller.session('u');
  assert.equal(s.state.channels.length, 0);
  s.state.allowed = true;
  s.controller.connect();
  assert.equal(s.state.channels[0].handlers.length, 1);
  assert.equal(s.state.channels[0].handlers[0].filter.table, 'ec_stock_revision');
  assert.equal(s.state.channels[0].handlers[0].filter.event, 'UPDATE');
  s.controller.connect();
  assert.equal(s.state.channels.length, 1);
});
test('large replacement bursts debounce to one read of the current view', async () => {
  const s = setup();
  s.controller.session('u');
  for (let i = 0; i < 2000; i++) s.event();
  s.state.view = 'safety';
  await s.tick();
  assert.equal(s.state.refreshes, 1);
  assert.deepEqual(s.state.views, ['safety']);
});
test('sign-out cancels queued refresh and ignores late old-channel events', async () => {
  const s = setup();
  s.controller.session('u');
  const old = s.state.channels[0];
  s.event();
  s.controller.session(null);
  old.handlers[0].cb();
  await s.tick();
  assert.equal(s.state.refreshes, 0);
  assert.equal(s.state.removed.length, 1);
});
test('account switch removes old channel and creates a new scoped one', () => {
  const s = setup();
  s.controller.session('u1');
  s.controller.session('u2');
  assert.equal(s.state.removed.length, 1);
  assert.equal(s.state.channels[1].name, 'kumho-stock-u2');
});
test('hidden page invalidates cache but defers requests until visible', async () => {
  const s = setup();
  s.controller.session('u');
  s.state.visible = false;
  s.event();
  await s.tick();
  assert.equal(s.state.refreshes, 0);
  s.state.visible = true;
  s.controller.notify();
  await s.tick();
  assert.equal(s.state.refreshes, 1);
});
test('reconnection causes a fresh read for events missed offline', async () => {
  const s = setup();
  s.controller.session('u');
  s.state.channels[0].status('SUBSCRIBED');
  await s.tick();
  assert.equal(s.state.refreshes, 1);
});
test('permission loss prevents refresh and disconnects when checked', async () => {
  const s = setup();
  s.controller.session('u');
  s.event();
  s.state.allowed = false;
  await s.tick();
  assert.equal(s.state.refreshes, 0);
  s.controller.connect();
  assert.equal(s.state.removed.length, 1);
});
test('events during a slow refresh trigger one follow-up, never overlapping', async () => {
  const s = setup();
  s.controller.session('u');
  let finish;
  s.state.defer = new Promise((r) => (finish = r));
  s.event();
  const first = s.tick();
  s.event();
  await s.tick();
  assert.equal(s.state.refreshes, 1);
  finish();
  await first;
  s.state.defer = null;
  await s.tick();
  assert.equal(s.state.refreshes, 2);
});
test('dispose removes subscriptions and ignores later notifications', async () => {
  const s = setup();
  s.controller.session('u');
  s.controller.dispose();
  s.controller.notify();
  await s.tick();
  assert.equal(s.state.refreshes, 0);
  assert.equal(s.state.removed.length, 1);
});

function browserSetup({ role = 'user', permission = 'safety', view = 'wh_mat' } = {}) {
  const state = {
    channels: [],
    removed: [],
    timers: new Map(),
    calls: [],
    invalidations: [],
    authUnsubscribed: 0,
  };
  let next = 0;
  const target = () => {
    const handlers = new Map();
    return {
      addEventListener: (n, f) => handlers.set(n, f),
      removeEventListener: (n, f) => {
        if (handlers.get(n) === f) handlers.delete(n);
      },
      emit: (n, e = {}) => handlers.get(n)?.(e),
      handlers,
    };
  };
  const win = target(),
    doc = Object.assign(target(), { visibilityState: 'visible' });
  const client = {
    channel(name) {
      const c = {
        name,
        handlers: [],
        on(type, filter, cb) {
          this.handlers.push({ filter, cb });
          return this;
        },
        subscribe(cb) {
          this.status = cb;
          return this;
        },
      };
      state.channels.push(c);
      return c;
    },
    removeChannel(c) {
      state.removed.push(c);
      return Promise.resolve();
    },
    auth: {
      onAuthStateChange(cb) {
        state.auth = cb;
        return {
          data: {
            subscription: {
              unsubscribe() {
                state.authUnsubscribed++;
              },
            },
          },
        };
      },
      getSession: async () => ({ data: { session: { user: { id: 'normal-user' } } } }),
    },
  };
  Object.assign(win, {
    kumhoSB: () => client,
    whInvalidate: () => state.invalidations.push('warehouse'),
    itemsStockInvalidate: (reset) => state.invalidations.push(reset ? 'items-reset' : 'items'),
    whOpen: async (id) => state.calls.push(id),
    safetyStockChanged: async (id) => state.calls.push(id),
    itemsStockChanged: async () => state.calls.push('items'),
  });
  const ctx = {
    window: win,
    document: doc,
    me: { user: 'ordinary', role },
    can: (key) => key === permission,
    curItem: view,
    Promise,
    setTimeout(f) {
      assert.equal(this, undefined, 'native timer must be called unbound');
      state.timers.set(++next, f);
      return next;
    },
    clearTimeout(id) {
      assert.equal(this, undefined, 'native timer must be called unbound');
      state.timers.delete(id);
    },
  };
  vm.runInNewContext(source, ctx);
  const settle = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  const tick = async () => {
    await settle();
    const ts = [...state.timers.values()];
    state.timers.clear();
    for (const f of ts) await f();
  };
  return { state, ctx, win, doc, settle, tick, event: () => state.channels.at(-1)?.handlers[0].cb() };
}
test('normal users with either stock permission refresh only their active view', async () => {
  for (const permission of ['safety', 'stockEdit'])
    for (const view of ['wh_mat', 'wh_prod', 'wh_dev', 'items', 'safety', 'board', 'dash']) {
      const s = browserSetup({ permission, view });
      await s.tick();
      assert.equal(s.state.channels.length, 1);
      assert.deepEqual(s.state.calls, view === 'dash' ? [] : [view]);
    }
});
test('anonymous, unapproved, worker and users without stock permission do not subscribe', async () => {
  for (const role of ['none', 'worker']) {
    const s = browserSetup({ role });
    await s.tick();
    assert.equal(s.state.channels.length, 0);
  }
  const s = browserSetup({ permission: 'import' });
  await s.tick();
  assert.equal(s.state.channels.length, 0);
  s.ctx.me = null;
  s.state.auth('SIGNED_OUT', null);
  await s.tick();
  assert.equal(s.state.channels.length, 0);
});
test('BFcache restoration reconnects, while actual unload disposes all listeners', async () => {
  const s = browserSetup();
  await s.tick();
  s.win.emit('pagehide', { persisted: true });
  assert.equal(s.state.removed.length, 1);
  assert.equal(s.state.authUnsubscribed, 0);
  s.state.auth('TOKEN_REFRESHED', { user: { id: 'normal-user' } });
  s.win.emit('focus');
  await s.tick();
  assert.equal(s.state.channels.length, 1);
  s.win.emit('pageshow', { persisted: true });
  await s.tick();
  assert.equal(s.state.channels.length, 2);
  assert.equal(s.state.calls.length, 2);
  s.win.emit('pagehide', { persisted: false });
  assert.equal(s.state.authUnsubscribed, 1);
  assert.equal(s.win.handlers.size, 0);
  assert.equal(s.doc.handlers.size, 0);
});
test('browser sign-out cancels queued reads and clears both caches', async () => {
  const s = browserSetup();
  await s.tick();
  s.state.calls.length = 0;
  s.event();
  s.ctx.me = null;
  s.state.auth('SIGNED_OUT', null);
  await s.tick();
  assert.deepEqual(s.state.calls, []);
  assert.equal(s.state.removed.length, 1);
  assert.equal(s.state.invalidations.at(-1), 'items-reset');
});
const itemSource = await readFile(new URL('../js/ui-items.js', import.meta.url), 'utf8');
function itemSetup() {
  const state = { editing: false, reads: 0, renders: 0, defer: null };
  const client = {
    from() {
      return {
        select() {
          return this;
        },
        order() {
          return this;
        },
        async range() {
          state.reads++;
          if (state.defer) await state.defer;
          return { data: [{ item_code: 'FAKE', qty: 12 }], error: null };
        },
      };
    },
  };
  const ctx = {
    window: { kumhoSB: () => client },
    kumhoSB: () => client,
    me: { user: 'ordinary' },
    can: () => true,
    curItem: 'items',
    console,
    document: { getElementById: () => ({ querySelector: () => (state.editing ? {} : null) }) },
    renderItems: () => state.renders++,
  };
  vm.createContext(ctx);
  vm.runInContext(
    itemSource.slice(
      itemSource.indexOf('  let stockNow=null'),
      itemSource.indexOf('  function stockCell'),
    ),
    ctx,
  );
  return { ctx, state, cache: () => vm.runInContext('stockNow', ctx) };
}
test('item edits defer stock reload, then closing an edit can read the invalidated cache', async () => {
  const s = itemSetup();
  await s.ctx.window.itemsStockChanged();
  assert.equal(s.cache().get('FAKE').qty, 12);
  s.state.editing = true;
  s.ctx.window.itemsStockInvalidate();
  await s.ctx.window.itemsStockChanged();
  assert.equal(s.state.reads, 1);
  assert.equal(s.cache().get('FAKE').qty, 12);
  s.state.editing = false;
  await s.ctx.window.itemsStockChanged();
  assert.equal(s.state.reads, 2);
  assert.equal(s.state.renders, 2);
});
test('item load never redraws an editor started while the request was pending', async () => {
  const s = itemSetup();
  let done;
  s.state.defer = new Promise((r) => (done = r));
  const pending = s.ctx.window.itemsStockChanged();
  s.state.editing = true;
  done();
  await pending;
  assert.equal(s.state.renders, 0);
  assert.equal(s.cache().get('FAKE').qty, 12);
});
test('item cache cannot be populated by a request from the previous account', async () => {
  const s = itemSetup();
  let done;
  s.state.defer = new Promise((r) => (done = r));
  const pending = s.ctx.window.itemsStockChanged();
  s.ctx.me = { user: 'another' };
  s.ctx.window.itemsStockInvalidate(true);
  done();
  await pending;
  assert.equal(s.cache(), null);
  assert.equal(s.state.renders, 0);
});
const safetySource = await readFile(new URL('../js/ui-safety.js', import.meta.url), 'utf8');
function safetySetup() {
  const state = { editing: false, reads: 0, renders: 0, defer: null };
  const elements = new Map();
  function el(id) {
    if (!elements.has(id))
      elements.set(id, {
        value: id === 'ss-service' ? 'unsaved' : '',
        querySelector: () => (state.editing ? {} : null),
        classList: {
          toggle(key, on) {
            state[key] = on;
          },
        },
        replaceChildren() {
          state.renders++;
        },
      });
    return elements.get(id);
  }
  const client = {
    rpc() {
      return {
        async range() {
          state.reads++;
          if (state.defer) await state.defer;
          return { data: state.rows || [], error: null };
        },
      };
    },
  };
  const ctx = {
    window: { kumhoSB: () => client },
    document: { getElementById: el },
    can: () => true,
    me: { user: 'ordinary' },
    curItem: 'safety',
    console,
  };
  vm.runInNewContext(safetySource, ctx);
  return { state, ctx, el };
}
test('safety refresh updates date warnings when the freshness helper is loaded', async () => {
  const s = safetySetup();
  s.state.rows = [{ item_code: 'TEST', status: '적정', as_of: '2026-02-30' }];
  s.ctx.window.kumhoFresh = {
    status: (date) => ({
      warn: date === '2026-02-30',
      label: date === '2026-02-30' ? '날짜 오류' : '오늘',
    }),
  };
  await s.ctx.window.safetyStockChanged('safety');
  assert.equal(s.state.stale, true);
  assert.match(s.el('ss-asof').textContent, /날짜 오류/);
  s.state.rows[0].as_of = '2026-03-01';
  await s.ctx.window.safetyStockChanged('safety');
  assert.equal(s.state.stale, false);
  assert.match(s.el('ss-asof').textContent, /오늘/);
});
test('safety stock refresh preserves unsaved calculation settings', async () => {
  const s = safetySetup();
  await s.ctx.window.safetyStockChanged('safety');
  assert.equal(s.el('ss-service').value, 'unsaved');
  assert.equal(s.state.reads, 1);
  assert.equal(s.state.renders, 1);
});
test('safety refresh preserves inline edits both before and during a request', async () => {
  const s = safetySetup();
  s.state.editing = true;
  await s.ctx.window.safetyStockChanged('safety');
  assert.equal(s.state.reads, 0);
  s.state.editing = false;
  let done;
  s.state.defer = new Promise((r) => (done = r));
  const pending = s.ctx.window.safetyStockChanged('safety');
  s.state.editing = true;
  done();
  await pending;
  assert.equal(s.state.renders, 0);
});
test('safety refresh does not render data after sign-out', async () => {
  const s = safetySetup();
  let done;
  s.state.defer = new Promise((r) => (done = r));
  const pending = s.ctx.window.safetyStockChanged('safety');
  s.ctx.me = null;
  done();
  await pending;
  assert.equal(s.state.renders, 0);
});

const warehouseSource = await readFile(new URL('../js/ui-warehouse.js', import.meta.url), 'utf8');
function warehouseSetup() {
  const state = { reads: 0, defer: null, error: null };
  const client = {
    from() {
      return {
        select() {
          return this;
        },
        order() {
          return this;
        },
        async range() {
          state.reads++;
          if (state.defer) await state.defer;
          return { data: [{ item_code: 'FAKE', wh: '제품창고', qty: 8 }], error: state.error };
        },
      };
    },
  };
  const ctx = {
    window: { kumhoSB: () => client },
    kumhoSB: () => client,
    document: { getElementById: () => ({}) },
    me: { user: 'ordinary' },
    can: () => true,
  };
  vm.runInNewContext(
    warehouseSource.slice(0, warehouseSource.indexOf('  function tabsOf')) +
      'window.testLoad=load;window.testCache=()=>data;})();',
    ctx,
  );
  return { state, ctx };
}
test('warehouse invalidation discards an in-flight old snapshot and allows a fresh read', async () => {
  const s = warehouseSetup();
  let done;
  s.state.defer = new Promise((r) => (done = r));
  const pending = s.ctx.window.testLoad();
  s.ctx.window.whInvalidate();
  done();
  await pending;
  assert.equal(s.ctx.window.testCache(), null);
  s.state.defer = null;
  await s.ctx.window.testLoad();
  assert.equal(s.ctx.window.testCache()[0].qty, 8);
  assert.equal(s.state.reads, 2);
});
test('warehouse cache rejects another user snapshot and retries after failed reads', async () => {
  const s = warehouseSetup();
  let done;
  s.state.defer = new Promise((r) => (done = r));
  const pending = s.ctx.window.testLoad();
  s.ctx.me = { user: 'another' };
  done();
  await pending;
  assert.equal(s.ctx.window.testCache(), null);
  s.state.defer = null;
  s.state.error = new Error('offline');
  await assert.rejects(s.ctx.window.testLoad(), /offline/);
  s.state.error = null;
  await s.ctx.window.testLoad();
  assert.equal(s.ctx.window.testCache()[0].qty, 8);
});
