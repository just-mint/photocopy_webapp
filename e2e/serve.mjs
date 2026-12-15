import { randomUUID } from "node:crypto";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const cwd = await mkdtemp(join(tmpdir(), "photocopy-e2e-"));
// Copy only application inputs. Next automatically loads .env files from cwd.
const env = {
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  SESSION_SECRET: randomUUID(),
  INITIAL_COUNTER_PIN: "3741",
  INITIAL_OWNER_PIN: "8562",
};
for (const key of ["PATH", "HOME", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "CI"]) {
  if (process.env[key]) env[key] = process.env[key];
}

let child;
let stopping = false;
function stop() {
  stopping = true;
  child?.kill("SIGTERM");
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

async function run(args) {
  if (stopping) return;
  child = spawn(process.execPath, [next, ...args], { cwd, env, stdio: "inherit" });
  const [code] = await once(child, "exit");
  if (!stopping && code !== 0) throw new Error("Next failed during " + args[0]);
}

try {
  for (const name of ["src", "public", "package.json", "tsconfig.json", "next.config.ts", "postcss.config.mjs"]) {
    await cp(name, join(cwd, name), { recursive: true });
  }
  await symlink(resolve("node_modules"), join(cwd, "node_modules"), "junction");
  await run(["build"]);
  await run(["start", "--hostname", "127.0.0.1", "--port", "3185"]);
} finally {
  await rm(cwd, { recursive: true, force: true });
}
