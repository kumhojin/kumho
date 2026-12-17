/* 재고 변경 알림은 자료 자체를 쓰지 않고, 현재 계정 권한으로 다시 읽는다.
   ec_stock_revision의 Supabase Realtime publication 활성화가 별도로 필요하다. */
(function () {
  // 한국 영업시간 중 수집이 멎어도 알림 없이 경고가 나타나야 한다.
  function syncLabel(info, now = Date.now()) {
    const hour = 3600000;
    const local = (time) => new Date(time + 9 * hour);
    const korean = local(now);
    const inShift =
      korean.getUTCDay() >= 1 &&
      korean.getUTCDay() <= 5 &&
      korean.getUTCHours() >= 7 &&
      korean.getUTCHours() < 20;
    if (!info) return { text: '자동 갱신 시각을 확인할 수 없습니다.', warning: true };
    const stamp = Date.parse(info.last_sync_at);
    const known = Number.isFinite(stamp);
    const display = known ? local(stamp).toISOString() : '';
    const date =
      display.slice(0, 10) === korean.toISOString().slice(0, 10) ? '' : display.slice(0, 10) + ' ';
    const label = known
      ? '마지막 자동 갱신 ' + date + display.slice(11, 16) + ' (한국 시간)'
      : '자동 갱신 기록 없음';
    const opening =
      Date.UTC(korean.getUTCFullYear(), korean.getUTCMonth(), korean.getUTCDate(), 7) - 9 * hour;
    const stale = known && inShift && now - Math.max(stamp, opening) > hour;
    const problems = [];
    if (info.sync_failed) problems.push('최근 자동 갱신 실패');
    if (stale) problems.push('근무 시간 중 1시간 넘게 갱신되지 않았습니다.');
    return { text: [label, ...problems].join(' · '), warning: problems.length > 0 };
  }

  function createSyncStatus({ read, allowed, show, now }) {
    let request = 0,
      account = null,
      info;
    function reset() {
      request++;
      account = null;
      info = undefined;
      show(null);
    }
    function tick() {
      if (!account) return;
      if (account !== allowed()) return reset();
      if (info !== undefined) show(syncLabel(info, now()));
    }
    async function refresh() {
      const owner = allowed();
      if (!owner) return reset();
      if (owner !== account) {
        reset();
        account = owner;
      }
      const ticket = ++request;
      let value;
      try {
        value = await read();
      } catch {
        value = null;
      }
      if (ticket !== request) return;
      info = value ?? null;
      tick();
    }
    return { reset, tick, refresh };
  }

  function createStockRefresh(deps) {
    // Browser timers must not receive the dependency object as their receiver.
    const { setTimeout, clearTimeout } = deps;
    let channel = null,
      user = null,
      generation = 0,
      timer = null,
      busy = false,
      pending = false,
      disposed = false;
    const allowed = () => !!user && deps.allowed();
    function cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    }
    function disconnect() {
      generation++;
      cancel();
      pending = false;
      busy = false;
      const old = channel;
      channel = null;
      if (old) Promise.resolve(deps.client.removeChannel(old)).catch(() => {});
      deps.invalidate(true);
    }
    function notify() {
      if (disposed || !allowed()) return;
      deps.invalidate();
      pending = true;
      cancel();
      if (deps.visible()) timer = setTimeout(flush, 750);
    }
    async function flush() {
      timer = null;
      if (disposed || !pending || !allowed() || !deps.visible()) return;
      if (busy) return;
      pending = false;
      busy = true;
      const ticket = generation;
      try {
        await deps.refresh();
      } catch {
        /* UI readers display their own errors. */
      } finally {
        if (ticket === generation) {
          busy = false;
          if (pending) {
            cancel();
            timer = setTimeout(flush, 750);
          }
        }
      }
    }
    function connect() {
      if (disposed || !allowed()) {
        if (channel) disconnect();
        return;
      }
      if (channel) return;
      const ticket = generation;
      channel = deps.client
        .channel('kumho-stock-' + user)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'ec_stock_revision' },
          () => {
            if (ticket === generation) notify();
          },
        );
      channel.subscribe((status) => {
        if (ticket === generation && status === 'SUBSCRIBED') notify();
      });
    }
    function session(id) {
      if (disposed) return;
      if (user !== id) {
        disconnect();
        user = id || null;
      }
      connect();
    }
    return {
      session,
      connect,
      notify,
      stop() {
        disconnect();
        user = null;
      },
      dispose() {
        disposed = true;
        disconnect();
        user = null;
      },
    };
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createStockRefresh, syncLabel, createSyncStatus };
    return;
  }
  const client = window.kumhoSB && window.kumhoSB();
  if (!client) return;
  const syncStatus = createSyncStatus({
    now: () => Date.now(),
    allowed: () =>
      typeof me !== 'undefined' &&
      me &&
      ['admin', 'user'].includes(me.role) &&
      (can('safety') || can('stockEdit'))
        ? me.user
        : null,
    read: async () => {
      const { data, error } = await client
        .from('ec_stock_revision')
        .select('last_sync_at,sync_failed')
        .eq('id', 1)
        .maybeSingle();
      return error ? null : data;
    },
    show: (value) => {
      for (const id of ['wh-sync', 'ss-sync']) {
        const el = document.getElementById?.(id);
        if (!el) continue;
        const visible = value && (id !== 'ss-sync' || can('safety'));
        el.hidden = !visible;
        const text = visible ? value.text : '';
        if (el.textContent !== text) el.textContent = text;
        el.style.color = visible && value.warning ? 'var(--bad)' : '';
        el.style.fontWeight = visible && value.warning ? '700' : '';
      }
    },
  });
  const controller = createStockRefresh({
    client,
    setTimeout,
    clearTimeout,
    allowed: () =>
      typeof me !== 'undefined' &&
      !!me &&
      ['admin', 'user'].includes(me.role) &&
      typeof can === 'function' &&
      (can('safety') || can('stockEdit')),
    visible: () => document.visibilityState !== 'hidden',
    invalidate: (reset) => {
      if (reset) syncStatus.reset();
      if (window.whInvalidate) window.whInvalidate();
      if (window.itemsStockInvalidate) window.itemsStockInvalidate(reset);
    },
    refresh: async () => {
      if (typeof curItem === 'undefined') return;
      if (/^wh_/.test(curItem) && window.whOpen) await window.whOpen(curItem);
      else if (curItem === 'items' && window.itemsStockChanged) await window.itemsStockChanged();
      else if ((curItem === 'safety' || curItem === 'board') && window.safetyStockChanged)
        await window.safetyStockChanged(curItem);
    },
  });
  controller.updateStatus = syncStatus.refresh;
  // No network polling. Recompute elapsed time locally even if the server stops sending events.
  const statusTimer = window.setInterval?.(syncStatus.tick, 60000);
  let authRevision = 0,
    suspended = false;
  const auth = client.auth.onAuthStateChange((event, session) => {
    authRevision++;
    if (!suspended) controller.session(session && session.user ? session.user.id : null);
    // Profile-to-me assignment is async in auth.js; screen-open hooks reconnect once ready.
  });
  function restore() {
    const revision = authRevision;
    client.auth
      .getSession()
      .then(({ data }) => {
        if (!suspended && revision === authRevision) {
          controller.session(data && data.session && data.session.user ? data.session.user.id : null);
          controller.notify();
        }
      })
      .catch(() => {});
  }
  restore();
  window.kumhoStockRefresh = controller;
  const resume = () => {
    if (!suspended) {
      controller.connect();
      controller.notify();
    }
  };
  const show = (e) => {
    if (e.persisted) {
      suspended = false;
      restore();
    }
  };
  const hide = (e) => {
    suspended = true;
    authRevision++;
    if (e.persisted) {
      controller.stop();
      return;
    }
    controller.dispose();
    window.clearInterval?.(statusTimer);
    auth.data.subscription.unsubscribe();
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('focus', resume);
    window.removeEventListener('pageshow', show);
    window.removeEventListener('pagehide', hide);
  };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('focus', resume);
  window.addEventListener('pageshow', show);
  window.addEventListener('pagehide', hide);
})();
