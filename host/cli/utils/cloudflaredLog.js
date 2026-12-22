// Reads cloudflared's output. No I/O here, so every rule can be tested with sample logs.

const QUICK_TUNNEL_URL = /https:\/\/((?:[a-z0-9-]+\.)+trycloudflare\.com)/gi;
const API_HOST = "api.trycloudflare.com";
const METRICS_LINE = /Starting metrics server on \S*?:(\d+)\/metrics/;
const RATE_LIMIT_MARKS = [/429 Too Many Requests/i, /error code: 1015\b/i];

/** Joins pipe chunks into whole lines; a line only reaches onLine once it is complete. */
export function createLineReader(onLine) {
  let rest = "";
  return {
    push(chunk) {
      const parts = (rest + chunk).split(/\r?\n/);
      rest = parts.pop();
      parts.forEach((line) => onLine(line));
    },
    // The stream ended: whatever is left is a line that never got its newline.
    flush() {
      const last = rest;
      rest = "";
      if (last) onLine(last);
    },
  };
}

export function quickTunnelUrlFromHost(host) {
  const url = typeof host === "string" && host ? `https://${host}` : "";
  return parseQuickTunnelUrl(url) === url.toLowerCase() ? url.toLowerCase() || null : null;
}

export function parseQuickTunnelUrl(line) {
  const hosts = [...line.matchAll(QUICK_TUNNEL_URL)].map((m) => m[1].toLowerCase()).filter((h) => h !== API_HOST);
  return hosts.length ? `https://${hosts.at(-1)}` : null;
}

export function parseMetricsPort(line) {
  const m = line.match(METRICS_LINE);
  return m ? Number(m[1]) : null;
}

export function isRateLimitOutput(output) {
  return RATE_LIMIT_MARKS.some((mark) => mark.test(output));
}
