import { useTerminalStore } from "@/shared/stores/terminalStore";

// The Recent list lives on the main host so every browser and machine sees the same one.
// Local changes are pushed whole; the host echoes the list to every client.
let applying = false;
let lastKey = null;
let ready = false;

function apply(ids) {
  if (!Array.isArray(ids)) return;
  lastKey = ids.join(",");
  applying = true;
  useTerminalStore.getState().setRecentSessionIds(ids);
  applying = false;
}

// Called once per bus: listen for the host's list, then adopt it (keeping the session
// on screen at the top), or seed the host from this browser when it has none yet.
export function bindRecentSync(bus) {
  ready = false;
  bus.on("recentSessions", ({ ids } = {}) => { if (ready) apply(ids); });
  bus.emit("getRecentSessions", {}, (res) => {
    const local = useTerminalStore.getState().recentSessionIds;
    const hostIds = res?.success && Array.isArray(res.ids) ? res.ids : null;
    ready = true;
    if (hostIds?.length) {
      apply(hostIds);
      if (local[0]) useTerminalStore.getState().touchRecentSession(local[0]);
      return;
    }
    if (local.length) push(bus, local);
  });
}

function push(bus, ids) {
  const key = ids.join(",");
  if (key === lastKey) return;
  lastKey = key;
  bus?.emit("setRecentSessions", { ids }, () => {});
}

// One store subscription for the app's lifetime; it sends through whichever bus is current.
export function startRecentPush(getBus) {
  return useTerminalStore.subscribe((s, prev) => {
    if (applying || !ready || s.recentSessionIds === prev.recentSessionIds) return;
    push(getBus(), s.recentSessionIds);
  });
}
