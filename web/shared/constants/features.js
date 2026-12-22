// Feature flags — toggle features without touching logic
export const FEATURES = {
  localFirstConnection: false,  // Probe LAN before tunnel
};

// Behavior config — tunable parameters
export const BEHAVIOR = {
  retry: { interval: 2000, backoffFactor: 1.5, maxInterval: 15000, stableMs: 5000, shortLivesBeforeBackoff: 2, maxAttempts: 15, savedKeyMaxAttempts: 15, reconnectMaxAttempts: 15, updateReconnectMaxAttempts: 45 },
  reconnect: { fastFailThreshold: 3 },
  // Self-update modal: estimated phase thresholds (elapsed seconds) + hard timeout
  update: { installingAt: 4, restartingAt: 15, timeoutSec: 90 },
};
