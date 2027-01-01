// Serves the functions against the LOCAL Supabase with fake Spotify and Apple, then runs the tests.
// Usage: node supabase/tests/run-functions.ts [test files...]   (needs `npx supabase start` first)
import { execSync, spawn, spawnSync } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FAKE = "http://host.docker.internal:8765";

const status: Record<string, string> = {};
for (const line of execSync("npx supabase status -o env", { encoding: "utf8" }).split(/\r?\n/)) {
  const found = line.match(/^(\w+)="?(.*?)"?$/);
  if (found) status[found[1]] = found[2];
}
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(status.API_URL ?? "")) {
  throw new Error("These tests wipe data, so they only run against a local Supabase.");
}

const envFile = join(tmpdir(), "sosu-test-functions.env");
writeFileSync(
  envFile,
  [
    `SPOTIFY_ACCOUNTS_URL=${FAKE}/accounts`,
    `SPOTIFY_API_URL=${FAKE}/spotify`,
    `APPLE_BASE_URL=${FAKE}/apple`,
    "SPOTIFY_CLIENT_ID=fake-client-id",
    "TICK_SECRET=local-test-tick-secret",
    "SPOTIFY_RETRY_MS=10",
    "SPOTIFY_TIMEOUT_MS=1000",
    "QUEUE_RESEND=on",
    "SHUFFLE_PICK=0.99",
  ].join("\n"),
);

const server = spawn(`npx supabase functions serve --env-file "${envFile}"`, {
  shell: true,
  detached: process.platform !== "win32",
});
let serverLog = "";
server.stdout.on("data", (chunk) => (serverLog += chunk));
server.stderr.on("data", (chunk) => (serverLog += chunk));

function stopServer() {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
  else process.kill(-server.pid!);
  rmSync(envFile, { force: true });
}

let code = 1;
try {
  const deadline = Date.now() + 120_000;
  while (!serverLog.includes("Serving functions")) {
    if (Date.now() > deadline || server.exitCode !== null) throw new Error(`Functions did not start:\n${serverLog}`);
    await new Promise((done) => setTimeout(done, 500));
  }
  await new Promise((done) => setTimeout(done, 3000));

  const folder = join(import.meta.dirname, "functions");
  const files = process.argv.length > 2
    ? process.argv.slice(2)
    : readdirSync(folder).filter((f) => f.endsWith(".test.ts")).map((f) => join(folder, f));
  // Not spawnSync: that would stop us reading the server's output while the tests run.
  const tests = spawn(process.execPath, ["--test", "--test-concurrency=1", ...files], {
    stdio: "inherit",
    env: {
      ...process.env,
      SOSU_API_URL: status.API_URL,
      SOSU_ANON_KEY: status.ANON_KEY,
      SOSU_SERVICE_KEY: status.SERVICE_ROLE_KEY,
      SOSU_MAIL_URL: status.MAILPIT_URL,
    },
  });
  code = await new Promise<number>((done) => tests.on("close", (c) => done(c ?? 1)));

  // Every fake token contains "SECRET-". None may ever reach the server's log.
  if (serverLog.includes("SECRET-")) {
    console.error("FAIL: a token showed up in the function logs.");
    code = 1;
  }
  if (process.env.SOSU_SHOW_LOG) console.log(serverLog);
} finally {
  stopServer();
}
process.exit(code);
