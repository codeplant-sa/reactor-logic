import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

// Exercise an in-memory compilation before the production build creates dist.
const reservation = createServer().listen(0, "127.0.0.1");
await once(reservation, "listening");
const { port } = reservation.address();
reservation.close();
await once(reservation, "close");

const dev = spawn(process.execPath, [
  "node_modules/webpack-cli/bin/cli.js", "serve", "--mode", "development",
  "--host", "127.0.0.1", "--port", String(port)
], { stdio: "inherit" });
const exited = once(dev, "exit");
const base = "http://127.0.0.1:" + port;
try {
  const deadline = Date.now() + 45_000;
  let page;
  while (!page) {
    assert.equal(dev.exitCode, null, "Development server exited before startup");
    assert.ok(Date.now() < deadline, "Development server did not start");
    try {
      page = await fetch(base, { signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED") throw error;
      await delay(200);
    }
  }
  assert.equal(page.status, 200);
  assert.match(await page.text(), /bundle\.[\da-f]+\.js/);
  for (const path of ["/intro-sm.m4v", "/intro-poster.jpg"]) {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.doesNotMatch(response.headers.get("content-type") ?? "", /text\/html/);
    assert.ok((await response.arrayBuffer()).byteLength > 1024);
  }
} finally {
  dev.kill("SIGTERM");
  const timer = setTimeout(() => dev.kill("SIGKILL"), 5000);
  await exited;
  clearTimeout(timer);
}
