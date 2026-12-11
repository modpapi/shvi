import pkg from "../package.json";

// The CLI has its own version. The ScriptHook VI engine and SDK it targets by default (the release of
// modpapi/scripthook-vi that `shvi new`, `shvi sdk install` and `shvi install` fetch) is "shvi.sdk" in package.json.
export const VERSION: string = pkg.version;
export const SDK_VERSION: string = (pkg as { shvi: { sdk: string } }).shvi.sdk;

// Where the CLI binaries and install scripts are released (generated CI workflows install from here).
export const CLI_REPO: string = process.env.SHVI_CLI_REPO || "modpapi/shvi";
