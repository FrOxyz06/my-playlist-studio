import fs from 'node:fs'; import path from 'node:path';
import { parseRows, addPlays, emptyLibrary } from '../src/core/history.js';
/** Load every streaming-history JSON in a folder. */
export function loadFolder(dir) {
  let rows = [];
  for (const f of fs.readdirSync(dir)) if (/streaming_?history.*\.json$/i.test(f)) rows = rows.concat(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  return { rows, library: addPlays(emptyLibrary(), parseRows(rows)).library };
}
