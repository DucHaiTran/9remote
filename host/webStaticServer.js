// Runs the static web port by itself, without the host (the host starts its own copy at boot).
// Usage: node host/webStaticServer.js --root <web export dir> [--port 2200]
import { parseArgs } from "util";
import { resolve } from "path";
import { WEB_STATIC_PORT } from "./lib/constants.js";
import { startWebStaticServer } from "./lib/webStatic.js";

const { values } = parseArgs({ options: { root: { type: "string" }, port: { type: "string" } } });
if (!values.root) {
  console.error("Usage: node host/webStaticServer.js --root <web export dir> [--port <port>]");
  process.exit(1);
}
const root = resolve(values.root);
const port = Number(values.port || WEB_STATIC_PORT);

try {
  const server = await startWebStaticServer({ root, port });
  console.log(`Static web on port ${port} from ${root}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
  }
} catch (err) {
  console.error(`Static web failed to start: ${err?.message || err}`);
  process.exit(1);
}
