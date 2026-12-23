import { io } from "socket.io-client";
import { LAN_HEAD_START_MS, LAN_GIVE_UP_MS } from "@/shared/constants/transport";
import { freshAuth } from "./freshAuth";

const DEFAULT_SOCKET_OPTIONS = {
  transports: ["websocket"],
  reconnection: false
};

/**
 * LocalFirstAdapter — dials the LAN address first and the tunnel when the LAN refuses, or has
 * said nothing for LAN_HEAD_START_MS. An address on another network swallows packets instead of
 * refusing, so waiting for its error alone cost up to socket.io's own 20 s.
 *
 * The LAN dial is not cut off then: a slow but living LAN still wins, and one that answers after
 * the tunnel did is handed over too — the caller moves onto it.
 */
export class LocalFirstAdapter {
  constructor({ tunnelUrl, localIp, namespace = "", socketOptions = {} }) {
    this._tunnelUrl = tunnelUrl;
    this._localIp = localIp;
    this._namespace = namespace;
    this._socketOptions = socketOptions;
    // True while the LAN may still answer and take over from the tunnel.
    this.lanPending = false;
  }

  /** @returns {() => void} stops whatever is still dialling; sockets already handed over are left alone. */
  connect({ onSocket, onFail }) {
    const dials = new Set();
    let winner = null;
    let stopped = false;
    let headStart = null;

    const close = (socket) => {
      dials.delete(socket);
      try { socket.disconnect(); } catch {}
    };

    const dial = (base, mode, options, { onOpen, onError }) => {
      const socket = io(this._namespace ? `${base}${this._namespace}` : base, {
        ...DEFAULT_SOCKET_OPTIONS,
        ...this._socketOptions,
        ...options,
        path: "/socket.io",
        // Function form: socket.io calls it per (re)connect, so a TAIL that
        // arrived mid-session (enrollment) is picked up without a fresh mount.
        auth: (cb) => { freshAuth(this._socketOptions.auth, mode).then(cb); }
      });
      dials.add(socket);
      // One settle per dial: socket.io keeps emitting connect_error after a successful connect.
      socket.once("connect", () => { if (dials.delete(socket)) onOpen(socket); });
      socket.once("connect_error", () => { if (dials.has(socket)) { close(socket); onError(); } });
    };

    const failWhenAllDone = () => { if (!winner && !stopped && !dials.size) onFail?.(); };

    let tunnelStarted = false;
    const startTunnel = () => {
      clearTimeout(headStart);
      if (tunnelStarted || winner || stopped) return;
      tunnelStarted = true;
      // Mode label follows the ENDPOINT, not the code path: connecting to the
      // page's own origin (host-served workspace) IS the local carrier, even
      // though it rides this function rather than the localIp probe.
      const mode = this._tunnelUrl === window.location.origin ? "local" : "tunnel";
      dial(this._tunnelUrl, mode, null, {
        onOpen: (socket) => { winner = "tunnel"; onSocket(socket, mode); },
        onError: failWhenAllDone
      });
    };

    const stop = () => {
      stopped = true;
      this.lanPending = false;
      clearTimeout(headStart);
      for (const socket of [...dials]) close(socket);
    };

    // HTTPS pages block ws:// (Mixed Content), and no localIp means no probe
    // target — both go straight to the tunnel URL (which in local mode IS the
    // loopback origin, so nothing is lost by skipping the probe).
    if (!this._localIp || window.location.protocol === "https:") {
      startTunnel();
      return stop;
    }

    if (this._tunnelUrl) headStart = setTimeout(startTunnel, LAN_HEAD_START_MS);
    this.lanPending = true;
    dial(`http://${this._localIp}`, "local", { timeout: LAN_GIVE_UP_MS }, {
      onOpen: (socket) => {
        winner = "local";
        this.lanPending = false;
        clearTimeout(headStart);
        for (const other of [...dials]) close(other);
        onSocket(socket, "local");
      },
      onError: () => {
        this.lanPending = false;
        if (this._tunnelUrl) startTunnel();
        failWhenAllDone();
      }
    });
    return stop;
  }
}
