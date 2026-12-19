// Ego peer: a self-hosted, isolated Digifall network on localhost.
// Runs a private relay plus a headless leaderboard peer whose state lives in
// nodes/ego/state/ (gitignored). Point a client at the printed relay address.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const state = path.join(root, "nodes/ego/state");
const port = process.env.DIGIFALL_EGO_PORT || "43211";
const dataPath = path.join(state, "data.json");

await fs.mkdir(state, { recursive: true });
try {
  await fs.access(dataPath);
} catch {
  // Seed from the validated bootstrap snapshot; the node revalidates on load.
  await fs
    .copyFile(path.join(root, "nodes/leaderboard/data.json"), dataPath)
    .catch(() => {});
}

const children = [];
let stopping = false;
const run = (script, env) => {
  const child = spawn(process.execPath, [path.join(root, script)], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(
      `${script} exited (${code ?? signal}); shutting down ego peer`,
    );
    shutdown(code || 1);
  });
  return child;
};

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children)
    if (child.exitCode === null) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 200);
}
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

const relay = run("nodes/relay/relay.mjs", {
  DIGIFALL_RELAY_LISTEN: `/ip4/127.0.0.1/tcp/${port}/ws`,
  DIGIFALL_RELAY_PEERSTORE: path.join(state, "relay-peerstore"),
});
relay.stderr.pipe(process.stderr);

let buffer = "";
relay.stdout.on("data", function findAddress(chunk) {
  buffer += chunk;
  // Only complete lines: a chunk may end in the middle of the address.
  const lines = buffer.split("\n");
  buffer = lines.pop();
  const relayAddr = lines
    .map((line) => line.trim())
    .find((line) => line.includes("/ws/p2p/"));
  if (!relayAddr) return;
  relay.stdout.off("data", findAddress);
  buffer = "";
  const board = run("nodes/leaderboard/leaderboard.mjs", {
    DIGIFALL_RELAYS: relayAddr,
    DIGIFALL_LEADERBOARD_DATA: dataPath,
    DIGIFALL_LEADERBOARD_PEERSTORE: path.join(state, "leaderboard-peerstore"),
  });
  board.stdout.pipe(process.stdout);
  board.stderr.pipe(process.stderr);
  console.log(
    `\nEgo peer ready. Add this relay in the client (options → relays):\n${relayAddr}\n`,
  );
});
