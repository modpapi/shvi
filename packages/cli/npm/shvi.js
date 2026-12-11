#!/usr/bin/env node
// The `shvi` command of the @shvi/cli npm package. The CLI itself is a single compiled binary that npm (or bun) installs from the
// optional dependency matching this machine (@shvi/cli-<platform>-<arch>); this file only finds it and runs it, so
// neither node nor bun is needed to run shvi itself. Works when started by node or by bun.
"use strict";
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");

const target = `${process.platform}-${process.arch}`;
const pkg = `@shvi/cli-${target}`;
const exe = process.platform === "win32" ? "shvi.exe" : "shvi";

let bin;
try {
  bin = join(require.resolve(`${pkg}/package.json`), "..", "bin", exe);
} catch {
  const supported = ["win32-x64", "linux-x64", "darwin-x64", "darwin-arm64"];
  console.error(
    supported.includes(target)
      ? `shvi: ${pkg} is missing. Reinstall without skipping optional dependencies:\n  npm i -g @shvi/cli   or   bun add -g @shvi/cli`
      : `shvi: no build for ${target} yet (supported: ${supported.join(", ")}).`,
  );
  process.exit(1);
}

// Lets `shvi doctor` say how shvi was installed and how to update it.
const method = /[\\/]install[\\/]global[\\/]node_modules[\\/]/.test(__dirname) ? "bun" : "npm";
const r = spawnSync(bin, process.argv.slice(2), { stdio: "inherit", env: { ...process.env, SHVI_INSTALL_METHOD: method } });
if (r.error) {
  console.error(`shvi: could not start ${bin}: ${r.error.message}`);
  process.exit(1);
}
if (r.signal) process.kill(process.pid, r.signal);
process.exit(r.status ?? 1);
