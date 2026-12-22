// Runs the built server binary on a free port with its own temporary database, for the black-box tests and bench.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const ROOT = path.join(import.meta.dirname, "..");
const BINARY = process.env.PLANARY_BIN ? path.resolve(process.env.PLANARY_BIN) : path.join(ROOT, "server", "target", "debug", "planary");

export function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "planary-test-"));
}

// Opens the database file next to the running server. Rows can be read and written; SQLite handles the locking.
export function openFile(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000");
  return db;
}

// `dir` holds planary.db and logs/. The server starts there, so a developer's .env is not read.
export async function startServer({ dir = temporaryDirectory(), env = {} } = {}) {
  const child = spawn(BINARY, [], {
    cwd: dir,
    env: { API_PORT: "0", PLANARY_DB_PATH: "planary.db", PLANARY_WEB_ROOT: ROOT, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  let output = "";
  const base = await new Promise((resolve, reject) => {
    const read = (chunk) => {
      output += chunk;
      const listening = /listening on (\S+), db/.exec(output);
      if (listening) resolve(`http://${listening[1]}`);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`server exited with ${code}: ${output}`)));
  });
  return {
    base,
    dir,
    file: path.join(dir, "planary.db"),
    // Ends the process and returns its exit code; the directory stays for a restart.
    stop() {
      child.kill("SIGTERM");
      return exited;
    },
    async remove() {
      await this.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
