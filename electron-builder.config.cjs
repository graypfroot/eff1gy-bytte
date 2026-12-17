const config = {
  appId: "app.eff1gy.bytte",
  productName: "Eff1gy Bytte",
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  directories: { output: "release", buildResources: "build" },
  files: ["dist/**", "electron/**", "eff1gy/electron/link.cjs", "eff1gy/electron/install.cjs", "eff1gy/electron/emulators.cjs", "eff1gy/electron/updates.cjs", "build/icon.png", "assets/logo.png", "package.json"],
  win: { target: ["nsis"], icon: "build/icon.png" },
  nsis: { oneClick: true, artifactName: "Bytte-Setup.${ext}", perMachine: false, deleteAppDataOnUninstall: false },
  mac: { target: [{ target: "dmg", arch: ["universal"] }], icon: "build/icon.png", category: "public.app-category.utilities", identity: "-", hardenedRuntime: false },
  dmg: { artifactName: "Bytte-mac.${ext}" },
  linux: { target: ["AppImage", "deb"], icon: "build/icon.png", category: "Utility", synopsis: "Pokemon trading between saves, made by Eff1gy", maintainer: "graypfroot <368710366+graypfroot@users.noreply.github.com>" },
  appImage: { artifactName: "Bytte-linux.${ext}" },
  deb: { artifactName: "Bytte-ubuntu.${ext}" },
};

if (process.env.GITHUB_REPOSITORY) {
  const [owner, repo] = process.env.GITHUB_REPOSITORY.split("/");
  config.publish = [{ provider: "github", owner, repo, releaseType: "release" }];
}

module.exports = config;
