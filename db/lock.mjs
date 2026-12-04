// PGlite (embedded Postgres) opens its data directory exclusively: a second
// opener blocks forever on an internal mutex with no error. Its own
// postmaster.pid is not usable for this because it contains a virtual pid
// such as -42. So the prototype keeps its own lock file with a real pid and
// treats it as stale when that process is gone.
import fs from "node:fs";
import path from "node:path";

const LOCK_NAME = ".foodle.lock";

const pidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
};

export function dataDirOf(root) {
  return process.env.FOODLE_DATA || path.join(root, "data");
}

// Returns true when this process now owns the data directory.
export function acquire(dataDir, who) {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, LOCK_NAME);

  if (fs.existsSync(lockPath)) {
    const held = parseInt(String(fs.readFileSync(lockPath, "utf8")).trim(), 10);
    if (pidAlive(held)) {
      console.error(
        `\nThe database at ${dataDir} is in use by process ${held} (${who === "seed" ? "the running server" : "another instance"}).\n` +
        `Stop it first, then try again.\n`
      );
      return false;
    }
    // holder is gone, so the lock is stale
    fs.rmSync(lockPath, { force: true });
  }

  fs.writeFileSync(lockPath, String(process.pid));
  const release = () => { try { fs.rmSync(lockPath, { force: true }); } catch { /* already gone */ } };
  process.on("exit", release);
  process.on("SIGINT", () => { release(); process.exit(0); });
  process.on("SIGTERM", () => { release(); process.exit(0); });
  return true;
}
