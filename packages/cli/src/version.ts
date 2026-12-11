import pkg from "../package.json";

// The CLI has its own version. The ScriptHook VI engine and SDK it targets by default (the release of
// modpapi/scripthook-vi that `shvi new`, `shvi sdk install` and `shvi install` fetch) is "shvi.sdk" in package.json.
// The PS5 port has its own version line in modpapi/scripthook-vi-ps5: "shvi.ps5" is the release of it that
// `shvi install --layer ps5` and the PS5 SDK add-on (`shvi sdk install --ps5`, `shvi build --target ps5`) fetch.
export const VERSION: string = pkg.version;
const pins = (pkg as { shvi: { sdk: string; ps5: string } }).shvi;
export const SDK_VERSION: string = pins.sdk;
export const PS5_VERSION: string = pins.ps5;

// Where the CLI binaries and install scripts are released (generated CI workflows install from here).
export const CLI_REPO: string = process.env.SHVI_CLI_REPO || "modpapi/shvi";

// How this shvi was installed, and the command that updates it (shown by `shvi doctor`). The npm launcher sets
// SHVI_INSTALL_METHOD; the install scripts put the binary in ~/.shvi/bin; `bun src/cli.ts` is a checkout.
export function installMethod(): { method: string; update: string } {
  const env = process.env.SHVI_INSTALL_METHOD;
  if (env === "npm") return { method: "npm", update: "npm i -g @shvi/cli@latest" };
  if (env === "bun") return { method: "bun", update: "bun add -g @shvi/cli@latest" };
  if (/\.(ts|js)$/.test(process.argv[1] ?? "")) return { method: "source checkout", update: "git pull" };
  return process.platform === "win32"
    ? { method: "install script", update: "irm shvi.lol/install.ps1 | iex" }
    : { method: "install script", update: "curl -fsSL https://shvi.lol/install.sh | bash" };
}
