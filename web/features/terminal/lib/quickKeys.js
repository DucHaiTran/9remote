"use client";

// The phone grid's custom command keys. Where a key lives depends on its scope:
//   device     — this browser/app only (localStorage)
//   workspace  — the session's host, shown only in that workspace folder
//   host       — the session's host
//   os         — every host of one OS (Linux / Windows / macOS)
//   all        — every host of the account, so it follows you to W, WL, A and AL
// "os" and "all" keys are written to every host the browser can reach and merged back
// on read (newest edit wins), which is what carries them across hosts and installs.
import { useCallback, useEffect, useRef, useState } from "react";
import { useFleetStore, fleetBusOf } from "@/shared/stores/fleetStore";
import { connOf } from "@/shared/transport/hostConn";
import { QUICK_KEY_SCOPES, QUICK_KEYS_DEVICE_STORE } from "../constants/terminalConfig";

const SHARED = new Set(["all", "os"]);

export const newQuickKeyId = () => `qk${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function readDevice() {
  try { return JSON.parse(localStorage.getItem(QUICK_KEYS_DEVICE_STORE) || "[]"); } catch { return []; }
}
function writeDevice(keys) {
  try { localStorage.setItem(QUICK_KEYS_DEVICE_STORE, JSON.stringify(keys)); } catch {}
}

const ask = (bus, event, payload) => new Promise((resolve) => {
  if (!bus?.emit) return resolve(null);
  bus.emit(event, payload, (res) => resolve(res?.success ? res : null));
});

// Every host bus open right now: the viewed host's and each other host's.
function reachableBuses() {
  const st = useFleetStore.getState();
  const out = [];
  for (const h of Object.values(st.hosts)) {
    const bus = h.key === st.currentKey ? connOf(null).bus : fleetBusOf(h.key);
    if (bus) out.push(bus);
  }
  return out;
}

const newest = (lists) => {
  const byId = new Map();
  for (const k of lists.flat()) {
    const cur = byId.get(k.id);
    if (!cur || k.updatedAt > cur.updatedAt) byId.set(k.id, k);
  }
  return [...byId.values()];
};

// What a terminal shows: live keys whose scope matches its host and folder, oldest first.
export function visibleQuickKeys(keys, { platform, workspacePath }) {
  return keys
    .filter((k) => !k.deleted && k.type !== "pref")
    .filter((k) => k.scope !== "os" || k.os === platform)
    .filter((k) => k.scope !== "workspace" || (workspacePath && k.workspacePath === workspacePath))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

/** Keys for the terminal on `bus`, plus save/remove that write each scope where it lives. */
export function useQuickKeys(bus, enabled) {
  const [hostKeys, setHostKeys] = useState([]);
  const [deviceKeys, setDeviceKeys] = useState([]);
  const [platform, setPlatform] = useState(null);
  const busRef = useRef(bus);
  busRef.current = bus;

  const reload = useCallback(async () => {
    setDeviceKeys(readDevice());
    const own = await ask(busRef.current, "quickKeys:get", {});
    if (!own) return;
    setPlatform(own.platform);
    // Bring the shared keys every reachable host holds together, and hand back to each
    // host whatever it is missing or holds an older copy of.
    const others = reachableBuses().filter((b) => b !== busRef.current);
    const theirs = await Promise.all(others.map((b) => ask(b, "quickKeys:get", {})));
    const shared = newest([own, ...theirs].filter(Boolean).map((r) => r.keys.filter((k) => SHARED.has(k.scope) || k.deleted)));
    const ownIds = new Map(own.keys.map((k) => [k.id, k.updatedAt]));
    const missing = shared.filter((k) => !(ownIds.get(k.id) >= k.updatedAt));
    const merged = missing.length ? (await ask(busRef.current, "quickKeys:put", { keys: missing }))?.keys || own.keys : own.keys;
    setHostKeys(merged);
    theirs.forEach((r, i) => {
      if (!r) return;
      const have = new Map(r.keys.map((k) => [k.id, k.updatedAt]));
      const lacking = shared.filter((k) => !(have.get(k.id) >= k.updatedAt));
      if (lacking.length) ask(others[i], "quickKeys:put", { keys: lacking });
    });
  }, []);

  useEffect(() => { if (enabled && bus) reload(); }, [enabled, bus, reload]);

  const write = useCallback(async (key) => {
    if (key.scope === "device") {
      const next = [...readDevice().filter((k) => k.id !== key.id), ...(key.deleted ? [] : [key])];
      writeDevice(next);
      setDeviceKeys(next);
      return;
    }
    const targets = SHARED.has(key.scope) ? reachableBuses() : [busRef.current];
    if (!targets.includes(busRef.current)) targets.push(busRef.current);
    const results = await Promise.all(targets.map((b) => ask(b, "quickKeys:put", { keys: [key] })));
    const own = results[targets.indexOf(busRef.current)];
    if (own) setHostKeys(own.keys);
  }, []);

  const save = useCallback((key) => write({ ...key, updatedAt: Date.now(), order: key.order || Date.now() }), [write]);
  // Several keys in one go (a reorder): one put per host instead of one per key.
  const saveMany = useCallback(async (list) => {
    const now = Date.now();
    const stamped = list.map((k) => ({ ...k, updatedAt: now }));
    const device = stamped.filter((k) => k.scope === "device");
    if (device.length) {
      const ids = new Set(device.map((k) => k.id));
      const next = [...readDevice().filter((k) => !ids.has(k.id)), ...device];
      writeDevice(next);
      setDeviceKeys(next);
    }
    const hosted = stamped.filter((k) => k.scope !== "device");
    if (!hosted.length) return;
    const own = busRef.current;
    const perBus = new Map([[own, []]]);
    for (const k of hosted) {
      for (const b of (SHARED.has(k.scope) ? [...reachableBuses(), own] : [own])) {
        if (!perBus.has(b)) perBus.set(b, []);
        if (!perBus.get(b).includes(k)) perBus.get(b).push(k);
      }
    }
    const entries = [...perBus].filter(([, keys]) => keys.length);
    const results = await Promise.all(entries.map(([b, keys]) => ask(b, "quickKeys:put", { keys })));
    const mine = results[entries.findIndex(([b]) => b === own)];
    if (mine) setHostKeys(mine.keys);
  }, []);
  // A removed key's scope stays on the tombstone so it reaches the same hosts.
  const remove = useCallback((key) => write({ id: key.id, scope: key.scope, deleted: true, updatedAt: Date.now() }), [write]);

  // Account-wide keyboard settings ride the same store as "all" keys, so every host has them.
  const prefs = {};
  for (const k of hostKeys) if (k.type === "pref" && !k.deleted) prefs[k.name] = k.value;
  const setPref = useCallback((name, value) => {
    setHostKeys((list) => [...list.filter((k) => k.id !== `pref-${name}`), { id: `pref-${name}`, type: "pref", name, value, scope: "all" }]);
    return write({ id: `pref-${name}`, type: "pref", name, value, scope: "all", updatedAt: Date.now() });
  }, [write]);

  return { keys: [...hostKeys, ...deviceKeys.map((k) => ({ ...k, scope: "device" }))], platform, prefs, setPref, save, saveMany, remove, reload, scopes: QUICK_KEY_SCOPES };
}
