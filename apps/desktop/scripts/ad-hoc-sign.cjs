/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS hook loaded by electron-builder */
// Without a Developer ID certificate the app is signed ad hoc: unsigned arm64 code
// doesn't run at all, and macOS would call a downloaded unsigned app "damaged" instead
// of offering "Open Anyway" in System Settings → Privacy & Security.
const { execFileSync } = require("node:child_process");
const path = require("node:path");

exports.default = async function adHocSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  // A universal build packs each architecture into a *-temp dir first; signing those
  // would make the two halves differ, so only the merged app is signed
  if (context.appOutDir.endsWith("-temp")) return;

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);

  // Fuses switch off ways of running other code with the app's identity (ELECTRON_RUN_AS_NODE,
  // NODE_OPTIONS, --inspect, an unpacked "app" folder next to app.asar, file:// privileges).
  // Flipped here and not through electron-builder's `electronFuses`, which runs after this
  // hook and would break the signature made below. Cookie encryption stays off: with an
  // ad-hoc signature macOS would ask for the Keychain password after every update.
  const { flipFuses, FuseVersion, FuseV1Options } = require("@electron/fuses");
  await flipFuses(appPath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  });

  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
};
