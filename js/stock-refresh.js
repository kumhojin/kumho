/* 재고 변경 알림은 자료 자체를 쓰지 않고, 현재 계정 권한으로 다시 읽는다.
   ec_stock_revision의 Supabase Realtime publication 활성화가 별도로 필요하다. */
(function () {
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
    module.exports = { createStockRefresh };
    return;
  }
  const client = window.kumhoSB && window.kumhoSB();
  if (!client) return;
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
