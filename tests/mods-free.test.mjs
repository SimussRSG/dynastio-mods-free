import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  DEFAULT_CATALOG_PATH,
  ModManager,
  STATE_FILENAME,
  compareSemver,
  computeFileSha256,
  isVersionCompatible,
  validateCatalog
} from "../src/manager.mjs";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PATH = path.resolve(__dirname, "..", "bin", "modctl.mjs");

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dynastio-mods-free-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function createFixtureCatalog(baseDir, modsSpec) {
  const modsDir = path.join(baseDir, "mods");
  await mkdir(modsDir, { recursive: true });
  const mods = [];

  for (const spec of modsSpec) {
    const relFile = `mods/${spec.id}.rhai`;
    const fullFile = path.join(baseDir, relFile);
    await writeFile(fullFile, spec.content ?? `// ${spec.id}\n`, "utf8");
    const sha256 = spec.sha256 ?? (await computeFileSha256(fullFile));
    mods.push({
      id: spec.id,
      name: spec.name ?? spec.id,
      version: spec.version ?? "1.0.0",
      category: spec.category ?? "utility",
      description: spec.description ?? `Mod ${spec.id}`,
      file: relFile,
      sha256,
      min_server_version: spec.min_server_version ?? "1.4.0",
      dependencies: spec.dependencies ?? []
    });
  }

  const catalogPath = path.join(baseDir, "catalog.json");
  const catalog = { schema_version: 1, edition: "free", mods };
  await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  return { catalogPath, catalog };
}

describe("catalog schema and shipped Rhai mods integrity", () => {
  it("validates catalog.json schema and all 4 shipped .rhai SHA-256 checksums", async () => {
    const manager = new ModManager({ catalogPath: DEFAULT_CATALOG_PATH });
    const catalog = await manager.loadCatalog();

    assert.equal(catalog.schema_version, 1);
    assert.equal(catalog.edition, "free");
    assert.equal(catalog.mods.length, 4);

    const ids = catalog.mods.map((m) => m.id).sort();
    assert.deepEqual(ids, ["anti-spam", "auto-tips", "day-night-info", "welcome-banner"]);

    const verification = await manager.verify();
    assert.equal(verification.ok, true);
    assert.equal(verification.catalog.length, 4);
    for (const entry of verification.catalog) {
      assert.equal(entry.ok, true, `Expected ${entry.id} checksum to match`);
      assert.equal(entry.actual_sha256, entry.expected_sha256);
    }
  });

  it("rejects malformed catalog schemas", () => {
    assert.throws(() => validateCatalog({ schema_version: 2, edition: "free", mods: [] }), /schema_version/);
    assert.throws(() => validateCatalog({ schema_version: 1, edition: "paid", mods: [] }), /edition/);
    assert.throws(
      () =>
        validateCatalog({
          schema_version: 1,
          edition: "free",
          mods: [
            {
              id: "bad-sha",
              name: "Bad SHA",
              version: "1.0.0",
              category: "test",
              description: "Invalid sha",
              file: "mods/bad.rhai",
              sha256: "not-a-sha256",
              min_server_version: "1.4.0",
              dependencies: []
            }
          ]
        }),
      /invalid sha256/i
    );
  });

  it("compares semver versions accurately", () => {
    assert.equal(compareSemver("1.4.2", "1.4.1"), 1);
    assert.equal(compareSemver("1.4.0", "1.4.0"), 0);
    assert.equal(compareSemver("1.3.9", "1.4.0"), -1);
    assert.equal(isVersionCompatible("1.4.2", "1.4.1"), true);
    assert.equal(isVersionCompatible("1.4.0", "1.4.1"), false);
  });
});

describe("install -> verify -> update -> remove lifecycle", () => {
  it("completes full lifecycle in an isolated temp directory", async () => {
    await withTempDir(async (tmp) => {
      const targetDir = path.join(tmp, "server-mods");
      const manager = new ModManager({ catalogPath: DEFAULT_CATALOG_PATH });

      const beforeList = await manager.list({ targetDir });
      assert.equal(beforeList.mods.every((m) => !m.installed), true);

      const installRes = await manager.install("welcome-banner", {
        targetDir,
        serverVersion: "1.4.2"
      });
      assert.deepEqual(installRes.installed, ["welcome-banner"]);
      assert.equal(await exists(path.join(targetDir, "welcome-banner.rhai")), true);
      assert.equal(await exists(path.join(targetDir, STATE_FILENAME)), true);

      // Re-installing same version skips cleanly
      const reinstallRes = await manager.install("welcome-banner", {
        targetDir,
        serverVersion: "1.4.2"
      });
      assert.deepEqual(reinstallRes.installed, []);
      assert.deepEqual(reinstallRes.skipped, ["welcome-banner"]);

      // Verify catalog + installed state
      const verifyRes = await manager.verify({ targetDir });
      assert.equal(verifyRes.ok, true);
      assert.equal(verifyRes.installed.length, 1);
      assert.equal(verifyRes.installed[0].ok, true);

      // List reflects installed status
      const afterList = await manager.list({ targetDir });
      const wb = afterList.mods.find((m) => m.id === "welcome-banner");
      assert.equal(wb.installed, true);
      assert.equal(wb.installed_version, "1.0.0");

      // Update mod cleanly
      const updateRes = await manager.update("welcome-banner", {
        targetDir,
        serverVersion: "1.4.2"
      });
      assert.equal(updateRes.id, "welcome-banner");
      assert.equal(updateRes.version, "1.0.0");

      // Remove mod and verify cleanup
      const removeRes = await manager.remove("welcome-banner", { targetDir });
      assert.equal(removeRes.id, "welcome-banner");
      assert.equal(await exists(path.join(targetDir, "welcome-banner.rhai")), false);

      const state = JSON.parse(await readFile(path.join(targetDir, STATE_FILENAME), "utf8"));
      assert.deepEqual(state.installed, {});
    });
  });

  it("updates an installed mod when catalog ships a newer version", async () => {
    await withTempDir(async (tmp) => {
      const catDir = path.join(tmp, "catalog");
      const targetDir = path.join(tmp, "target");

      const { catalogPath } = await createFixtureCatalog(catDir, [
        { id: "sample", version: "1.0.0", content: "// v1\n" }
      ]);

      const manager = new ModManager({ catalogPath });
      await manager.install("sample", { targetDir, serverVersion: "1.4.2" });

      // Publish v1.1.0 in catalog
      await createFixtureCatalog(catDir, [
        { id: "sample", version: "1.1.0", content: "// v1.1 updated\n" }
      ]);

      const listBefore = await manager.list({ targetDir });
      assert.equal(listBefore.mods[0].update_available, true);

      const upd = await manager.update("sample", { targetDir, serverVersion: "1.4.2" });
      assert.equal(upd.previous_version, "1.0.0");
      assert.equal(upd.version, "1.1.0");
      assert.equal(upd.changed, true);

      const content = await readFile(path.join(targetDir, "sample.rhai"), "utf8");
      assert.equal(content, "// v1.1 updated\n");

      const verifyRes = await manager.verify({ targetDir });
      assert.equal(verifyRes.ok, true);
    });
  });
});

describe("dependency resolution, version compatibility, and SHA-256 tamper protection", () => {
  it("resolves recursive dependencies in topological order and protects dependents on remove", async () => {
    await withTempDir(async (tmp) => {
      const catDir = path.join(tmp, "catalog");
      const targetDir = path.join(tmp, "target");

      const { catalogPath } = await createFixtureCatalog(catDir, [
        { id: "core-lib", version: "1.0.0", dependencies: [] },
        { id: "chat-utils", version: "1.0.0", dependencies: ["core-lib"] },
        { id: "mega-pack", version: "1.0.0", dependencies: ["chat-utils"] }
      ]);

      const manager = new ModManager({ catalogPath });
      const res = await manager.install("mega-pack", { targetDir, serverVersion: "1.4.2" });

      assert.deepEqual(res.resolved_order, ["core-lib", "chat-utils", "mega-pack"]);
      assert.deepEqual(res.installed, ["core-lib", "chat-utils", "mega-pack"]);

      // Removing a required dependency without --force must fail
      await assert.rejects(
        () => manager.remove("core-lib", { targetDir }),
        /required by installed mod/i
      );

      // Removing with force succeeds
      await manager.remove("core-lib", { targetDir, force: true });
      assert.equal(await exists(path.join(targetDir, "core-lib.rhai")), false);
    });
  });

  it("rejects circular dependencies cleanly", async () => {
    await withTempDir(async (tmp) => {
      const catDir = path.join(tmp, "catalog");
      const targetDir = path.join(tmp, "target");

      const { catalogPath } = await createFixtureCatalog(catDir, [
        { id: "mod-a", dependencies: ["mod-b"] },
        { id: "mod-b", dependencies: ["mod-a"] }
      ]);

      const manager = new ModManager({ catalogPath });
      await assert.rejects(
        () => manager.install("mod-a", { targetDir }),
        /Circular dependency detected/i
      );
    });
  });

  it("rejects installation when server version is below min_server_version", async () => {
    await withTempDir(async (tmp) => {
      const targetDir = path.join(tmp, "target");
      const manager = new ModManager({ catalogPath: DEFAULT_CATALOG_PATH });

      // anti-spam requires >= 1.4.1
      await assert.rejects(
        () => manager.install("anti-spam", { targetDir, serverVersion: "1.4.0" }),
        /requires server version >= 1\.4\.1/i
      );
      assert.equal(await exists(path.join(targetDir, "anti-spam.rhai")), false);
    });
  });

  it("rejects tampered/corrupted source file BEFORE copying to target", async () => {
    await withTempDir(async (tmp) => {
      const catDir = path.join(tmp, "catalog");
      const targetDir = path.join(tmp, "target");

      const { catalogPath } = await createFixtureCatalog(catDir, [
        { id: "tampered", content: "// original clean code\n" }
      ]);

      // Tamper with the source file on disk after catalog.json was signed
      await writeFile(path.join(catDir, "mods", "tampered.rhai"), "// injected malicious code\n", "utf8");

      const manager = new ModManager({ catalogPath });
      await assert.rejects(
        () => manager.install("tampered", { targetDir, serverVersion: "1.4.2" }),
        /SHA-256 checksum mismatch/i
      );

      // Ensure target file was NEVER copied
      assert.equal(await exists(path.join(targetDir, "tampered.rhai")), false);

      // Verify reports checksum mismatch
      const verifyRes = await manager.verify();
      assert.equal(verifyRes.ok, false);
      assert.equal(verifyRes.catalog[0].reason, "checksum_mismatch");
    });
  });

  it("detects tampered installed mod file during verify", async () => {
    await withTempDir(async (tmp) => {
      const targetDir = path.join(tmp, "target");
      const manager = new ModManager({ catalogPath: DEFAULT_CATALOG_PATH });

      await manager.install("auto-tips", { targetDir, serverVersion: "1.4.2" });
      await writeFile(path.join(targetDir, "auto-tips.rhai"), "// corrupted on server\n", "utf8");

      const verifyRes = await manager.verify({ targetDir });
      assert.equal(verifyRes.ok, false);
      assert.equal(verifyRes.installed[0].id, "auto-tips");
      assert.equal(verifyRes.installed[0].reason, "checksum_mismatch");
    });
  });
});

describe("modctl CLI integration", () => {
  it("supports list, install, verify, update, and remove with --json", async () => {
    await withTempDir(async (tmp) => {
      const targetDir = path.join(tmp, "cli-target");

      const listOut = await execFileAsync(process.execPath, [CLI_PATH, "list", "--target", targetDir, "--json"]);
      const listJson = JSON.parse(listOut.stdout);
      assert.equal(listJson.edition, "free");
      assert.equal(listJson.mods.length, 4);

      const installOut = await execFileAsync(process.execPath, [
        CLI_PATH,
        "install",
        "day-night-info",
        "--target",
        targetDir,
        "--server-version",
        "1.4.2",
        "--json"
      ]);
      const installJson = JSON.parse(installOut.stdout);
      assert.deepEqual(installJson.installed, ["day-night-info"]);

      const verifyOut = await execFileAsync(process.execPath, [
        CLI_PATH,
        "verify",
        "--target",
        targetDir,
        "--json"
      ]);
      const verifyJson = JSON.parse(verifyOut.stdout);
      assert.equal(verifyJson.ok, true);

      const updateOut = await execFileAsync(process.execPath, [
        CLI_PATH,
        "update",
        "day-night-info",
        "--target",
        targetDir,
        "--json"
      ]);
      const updateJson = JSON.parse(updateOut.stdout);
      assert.equal(updateJson.action, "update");

      const removeOut = await execFileAsync(process.execPath, [
        CLI_PATH,
        "remove",
        "day-night-info",
        "--target",
        targetDir,
        "--json"
      ]);
      const removeJson = JSON.parse(removeOut.stdout);
      assert.equal(removeJson.action, "remove");
      assert.equal(removeJson.id, "day-night-info");
    });
  });
});
