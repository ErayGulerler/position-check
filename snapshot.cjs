// Optional local validator for a single authorized page read piped through stdin.
// No dependencies, network, browser control or file writes.
'use strict';
const check=require('./check.js');
try {
  const view=JSON.parse(require('node:fs').readFileSync(0,'utf8').replace(/^\uFEFF/,''));
  if (!view.at||!Number.isFinite(Date.parse(view.at))) throw new Error('Missing observation time');
  const snapshot=check(view,new Date(view.at).toISOString());
  process.stdout.write(JSON.stringify(snapshot,null,2)+'\n');
} catch {
  console.error('Snapshot rejected. Check observation time, complete tables and account totals. Keep the prior file.');
  process.exitCode=1;
}
