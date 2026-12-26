// Stops the process dead at the moment a restore swaps the database, as a power cut would.
const fs = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith("doneonce.db")) process.kill(process.pid, "SIGKILL");
  return rename(from, to);
};
syncBuiltinESMExports();
