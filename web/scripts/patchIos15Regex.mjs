// iOS 15 Safari throws "invalid group specifier name" on lookbehind and \p{}.
import { readFileSync, writeFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Exact Unicode classes at runtime, ASCII fallback only where \p{} is a parse error (Safari < 16.4).
const unicodePunctLine = (semi) =>
  `export const unicodePunctuation = regexCheck((() => { try { return new RegExp("[\\\\p{P}\\\\p{S}]", "u"); } catch { return /[!-/:-@[-\`{-~]/; } })())${semi}`;

const AUTOLINK = "node_modules/mdast-util-gfm-autolink-literal/lib/index.js";

const patches = [
  {
    // 2.0.x. Dropping the lookbehind is safe: findEmail re-checks the boundary at runtime via previous().
    file: AUTOLINK,
    from: "/(?<=^|\\s|\\p{P}|\\p{S})([-.\\w+]+)@([-\\w]+(?:\\.[-\\w]+)+)/gu",
    to: "/([-.\\w+]+)@([-\\w]+(?:\\.[-\\w]+)+)/g",
    optional: true
  },
  // 2.1.x guards every literal with a negative lookbehind. The URL one is re-checked by
  // previous() in findUrl; the others only stop a match starting mid-word, a cosmetic
  // difference for a chat renderer next to a parse error that blanks the page on iOS 15.
  { file: AUTOLINK, from: "/(?<![\\da-z])(https?:", to: "/(https?:", optional: true },
  { file: AUTOLINK, from: "/(?<![\\w+\\-.@])xmpp:", to: "/xmpp:", optional: true },
  { file: AUTOLINK, from: "/(?<![\\w+\\-.@])mailto:", to: "/mailto:", optional: true },
  { file: AUTOLINK, from: "/(?<![\\w+\\-.]|(?:^|[^\\d@A-Za-z])(?:mailto|xmpp):)([\\w+\\-.]+)@", to: "/([\\w+\\-.]+)@", optional: true },
  {
    file: "node_modules/micromark-util-character/index.js",
    from: "export const unicodePunctuation = regexCheck(/\\p{P}|\\p{S}/u);",
    to: unicodePunctLine(";")
  },
  {
    file: "node_modules/micromark-util-character/dev/index.js",
    from: "export const unicodePunctuation = regexCheck(/\\p{P}|\\p{S}/u)",
    to: unicodePunctLine("")
  }
];

for (const patch of patches) {
  const file = path.join(root, patch.file);
  const text = readFileSync(file, "utf8");
  if (text.includes(patch.from)) {
    writeFileSync(file, text.replace(patch.from, patch.to));
    console.log(`patched ${patch.file}`);
    continue;
  }
  if (patch.optional || text.includes(patch.to)) continue;
  throw new Error(`iOS 15 regex patch did not match ${patch.file}`);
}

// Optional entries cover more than one upstream version, so prove the result instead:
// no lookbehind may survive in the autolink module, whatever version is installed.
if (/\(\?<[=!]/.test(readFileSync(path.join(root, AUTOLINK), "utf8"))) {
  throw new Error(`iOS 15 regex patch left a lookbehind in ${AUTOLINK} (new upstream version?)`);
}
