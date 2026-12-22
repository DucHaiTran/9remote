// Shell text that frees a port by killing its listeners only: agent CLIs hold client
// connections to the same port and must survive.
export function killListenersSh(port) {
  return `lsof -nP -t -iTCP:${port} -sTCP:LISTEN | xargs kill -9 2>/dev/null || true`;
}

// Listening rows are the ones with an all-zero remote address; the state word is translated on
// localized Windows. inBatch doubles the % of the loop variable, as .bat files need.
export function killListenersCmd(port, { inBatch = false } = {}) {
  const v = inBatch ? "%%a" : "%a";
  return `for /f "tokens=5" ${v} in ('netstat -ano ^| findstr /C:":${port} " ^| findstr /C:" 0.0.0.0:0 " /C:" [::]:0 "') do taskkill /F /PID ${v}`;
}
