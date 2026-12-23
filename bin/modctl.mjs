#!/usr/bin/env node
import { ModManager } from "../src/manager.mjs";

function printHelp() {
  console.log(`modctl - Dynast.io Free Mods Manager

Usage:
  modctl list [--target <dir>] [--catalog <path>] [--json]
  modctl install <id> --target <dir> [--server-version <semver>] [--catalog <path>] [--json]
  modctl update <id> --target <dir> [--server-version <semver>] [--catalog <path>] [--json]
  modctl remove <id> --target <dir> [--force] [--catalog <path>] [--json]
  modctl verify [--target <dir>] [--catalog <path>] [--json]
`);
}

export function parseArgs(argv) {
  const positionals = [];
  const options = {
    json: false,
    force: false,
    targetDir: undefined,
    serverVersion: undefined,
    catalogPath: undefined
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      options.json = true;
    } else if (arg === "--force") {
      options.force = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--target") {
      const val = argv[++i];
      if (!val || val.startsWith("-")) throw new Error("Option --target requires a directory path.");
      options.targetDir = val;
    } else if (arg.startsWith("--target=")) {
      options.targetDir = arg.slice("--target=".length);
    } else if (arg === "--server-version") {
      const val = argv[++i];
      if (!val || val.startsWith("-")) throw new Error("Option --server-version requires a version string.");
      options.serverVersion = val;
    } else if (arg.startsWith("--server-version=")) {
      options.serverVersion = arg.slice("--server-version=".length);
    } else if (arg === "--catalog") {
      const val = argv[++i];
      if (!val || val.startsWith("-")) throw new Error("Option --catalog requires a file path.");
      options.catalogPath = val;
    } else if (arg.startsWith("--catalog=")) {
      options.catalogPath = arg.slice("--catalog=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  return { command: positionals[0], args: positionals.slice(1), options };
}

async function main() {
  const { command, args, options } = parseArgs(process.argv.slice(2));

  if (!command || command === "help" || options.help) {
    printHelp();
    return;
  }

  const manager = new ModManager({
    ...(options.catalogPath ? { catalogPath: options.catalogPath } : {})
  });

  let result;
  switch (command) {
    case "list": {
      result = await manager.list({ targetDir: options.targetDir });
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Dynast.io Mods Catalog (${result.edition}, schema v${result.schema_version})`);
        for (const mod of result.mods) {
          const status = mod.installed
            ? mod.update_available
              ? `installed v${mod.installed_version} -> v${mod.version} available`
              : `installed v${mod.installed_version}`
            : "available";
          console.log(`- ${mod.id} (${mod.version}) [${mod.category}] min>=${mod.min_server_version} :: ${status}`);
          console.log(`  ${mod.description}`);
        }
      }
      break;
    }

    case "install": {
      const modId = args[0];
      if (!modId) throw new Error("Usage: modctl install <id> --target <dir>");
      result = await manager.install(modId, {
        targetDir: options.targetDir,
        serverVersion: options.serverVersion
      });
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Installed: ${result.installed.join(", ") || "none"} (skipped: ${result.skipped.join(", ") || "none"})`);
      }
      break;
    }

    case "update": {
      const modId = args[0];
      if (!modId) throw new Error("Usage: modctl update <id> --target <dir>");
      result = await manager.update(modId, {
        targetDir: options.targetDir,
        serverVersion: options.serverVersion
      });
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Updated "${result.id}": ${result.previous_version} -> ${result.version}`);
      }
      break;
    }

    case "remove": {
      const modId = args[0];
      if (!modId) throw new Error("Usage: modctl remove <id> --target <dir>");
      result = await manager.remove(modId, {
        targetDir: options.targetDir,
        force: options.force
      });
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Removed "${result.id}" (${result.removed_file}) from ${result.target}`);
      }
      break;
    }

    case "verify": {
      result = await manager.verify({ targetDir: options.targetDir });
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Catalog verification: ${result.ok ? "PASS" : "FAIL"}`);
        for (const item of result.catalog) {
          console.log(`  [catalog] ${item.id}: ${item.ok ? "OK" : item.reason}`);
        }
        for (const item of result.installed) {
          console.log(`  [installed] ${item.id}: ${item.ok ? "OK" : item.reason}`);
        }
      }
      if (!result.ok) {
        process.exitCode = 1;
      }
      break;
    }

    default:
      throw new Error(`Unknown command: "${command}". Run 'modctl --help' for usage.`);
  }
}

main().catch((err) => {
  const wantsJson = process.argv.includes("--json");
  if (wantsJson) {
    console.error(JSON.stringify({ ok: false, error: err.message }, null, 2));
  } else {
    console.error(`Error: ${err.message}`);
  }
  process.exitCode = 1;
});
