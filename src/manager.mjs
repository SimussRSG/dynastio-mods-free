import { createHash } from "node:crypto";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_CATALOG_PATH = path.resolve(__dirname, "..", "catalog.json");
export const STATE_FILENAME = ".installed-mods.json";
const SHA256_RE = /^[a-f0-9]{64}$/;
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

export function parseSemver(version) {
  if (typeof version !== "string") {
    throw new Error(`Invalid semver version: ${String(version)}`);
  }
  const match = SEMVER_RE.exec(version.trim());
  if (!match) {
    throw new Error(`Invalid semver version: "${version}"`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) {
      return pa[i] > pb[i] ? 1 : -1;
    }
  }
  return 0;
}

export function isVersionCompatible(serverVersion, minServerVersion) {
  return compareSemver(serverVersion, minServerVersion) >= 0;
}

export async function computeFileSha256(filePath) {
  const data = await readFile(filePath);
  return createHash("sha256").update(data).digest("hex");
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export function validateCatalog(catalog) {
  if (!catalog || typeof catalog !== "object") {
    throw new Error("Catalog must be a JSON object.");
  }
  if (catalog.schema_version !== 1) {
    throw new Error(`Unsupported catalog schema_version: ${String(catalog.schema_version)}`);
  }
  if (catalog.edition !== "free") {
    throw new Error(`Unexpected catalog edition: ${String(catalog.edition)}`);
  }
  if (!Array.isArray(catalog.mods)) {
    throw new Error("Catalog 'mods' must be an array.");
  }

  const seenIds = new Set();
  const requiredStringFields = [
    "id",
    "name",
    "version",
    "category",
    "description",
    "file",
    "sha256",
    "min_server_version"
  ];

  for (const mod of catalog.mods) {
    if (!mod || typeof mod !== "object") {
      throw new Error("Each mod entry must be an object.");
    }
    for (const field of requiredStringFields) {
      if (typeof mod[field] !== "string" || mod[field].trim() === "") {
        throw new Error(`Mod "${mod.id ?? "<unknown>"}" is missing valid string field "${field}".`);
      }
    }
    if (seenIds.has(mod.id)) {
      throw new Error(`Duplicate mod id in catalog: "${mod.id}".`);
    }
    seenIds.add(mod.id);

    if (!SHA256_RE.test(mod.sha256)) {
      throw new Error(`Mod "${mod.id}" has invalid sha256 digest: "${mod.sha256}".`);
    }
    parseSemver(mod.version);
    parseSemver(mod.min_server_version);

    if (!Array.isArray(mod.dependencies) || !mod.dependencies.every((d) => typeof d === "string" && d.length > 0)) {
      throw new Error(`Mod "${mod.id}" must have a 'dependencies' array of non-empty strings.`);
    }
  }

  for (const mod of catalog.mods) {
    for (const depId of mod.dependencies) {
      if (!seenIds.has(depId)) {
        throw new Error(`Mod "${mod.id}" references unknown dependency "${depId}".`);
      }
    }
  }

  return catalog;
}

export class ModManager {
  constructor({ catalogPath = DEFAULT_CATALOG_PATH } = {}) {
    this.catalogPath = path.resolve(catalogPath);
    this.rootDir = path.dirname(this.catalogPath);
  }

  async loadCatalog() {
    const raw = await readFile(this.catalogPath, "utf8");
    const parsed = JSON.parse(raw);
    return validateCatalog(parsed);
  }

  resolveSourcePath(mod) {
    return path.resolve(this.rootDir, mod.file);
  }

  resolveTargetFilePath(targetDir, mod) {
    return path.join(path.resolve(targetDir), path.basename(mod.file));
  }

  resolveStatePath(targetDir) {
    return path.join(path.resolve(targetDir), STATE_FILENAME);
  }

  async readState(targetDir) {
    const statePath = this.resolveStatePath(targetDir);
    if (!(await fileExists(statePath))) {
      return { schema_version: 1, installed: {} };
    }
    const raw = await readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.installed !== "object") {
      throw new Error(`Corrupted state file at ${statePath}`);
    }
    return parsed;
  }

  async writeState(targetDir, state) {
    const resolvedTarget = path.resolve(targetDir);
    await mkdir(resolvedTarget, { recursive: true });
    const statePath = this.resolveStatePath(resolvedTarget);
    await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }

  resolveDependencies(catalog, modId) {
    const byId = new Map(catalog.mods.map((m) => [m.id, m]));
    if (!byId.has(modId)) {
      throw new Error(`Mod "${modId}" not found in catalog.`);
    }

    const order = [];
    const visiting = new Set();
    const visited = new Set();

    const visit = (id, stack) => {
      if (visited.has(id)) return;
      if (visiting.has(id)) {
        const cycle = [...stack, id].join(" -> ");
        throw new Error(`Circular dependency detected: ${cycle}`);
      }
      const mod = byId.get(id);
      if (!mod) {
        throw new Error(`Missing dependency "${id}" in catalog.`);
      }
      visiting.add(id);
      for (const depId of mod.dependencies) {
        visit(depId, [...stack, id]);
      }
      visiting.delete(id);
      visited.add(id);
      order.push(mod);
    };

    visit(modId, []);
    return order;
  }

  async verifyModSource(mod) {
    const sourcePath = this.resolveSourcePath(mod);
    if (!(await fileExists(sourcePath))) {
      throw new Error(`Source file missing for mod "${mod.id}": ${sourcePath}`);
    }
    const actualSha = await computeFileSha256(sourcePath);
    if (actualSha !== mod.sha256) {
      throw new Error(
        `SHA-256 checksum mismatch for mod "${mod.id}" (${mod.file}): expected ${mod.sha256}, got ${actualSha}`
      );
    }
    return { sourcePath, sha256: actualSha };
  }

  async list({ targetDir } = {}) {
    const catalog = await this.loadCatalog();
    const state = targetDir ? await this.readState(targetDir) : { schema_version: 1, installed: {} };

    const mods = catalog.mods.map((mod) => {
      const entry = state.installed[mod.id] ?? null;
      const installed = Boolean(entry);
      const updateAvailable = installed && compareSemver(mod.version, entry.version) > 0;
      return {
        ...mod,
        installed,
        installed_version: entry?.version ?? null,
        installed_at: entry?.installed_at ?? null,
        update_available: updateAvailable
      };
    });

    return {
      edition: catalog.edition,
      schema_version: catalog.schema_version,
      target: targetDir ? path.resolve(targetDir) : null,
      mods
    };
  }

  async install(modId, { targetDir, serverVersion } = {}) {
    if (!targetDir) {
      throw new Error("Missing required option: --target <dir>");
    }
    const resolvedTarget = path.resolve(targetDir);
    const catalog = await this.loadCatalog();
    const plan = this.resolveDependencies(catalog, modId);

    // Pre-flight 1: Server version compatibility check for entire resolution chain
    if (serverVersion) {
      for (const mod of plan) {
        if (!isVersionCompatible(serverVersion, mod.min_server_version)) {
          throw new Error(
            `Mod "${mod.id}" requires server version >= ${mod.min_server_version}, but target server is ${serverVersion}.`
          );
        }
      }
    }

    // Pre-flight 2: SHA-256 verification of ALL source files BEFORE touching targetDir
    const verifiedSources = new Map();
    for (const mod of plan) {
      const verified = await this.verifyModSource(mod);
      verifiedSources.set(mod.id, verified);
    }

    await mkdir(resolvedTarget, { recursive: true });
    const state = await this.readState(resolvedTarget);
    const installedNow = [];
    const skipped = [];
    const nowIso = new Date().toISOString();

    for (const mod of plan) {
      const existing = state.installed[mod.id];
      const destPath = this.resolveTargetFilePath(resolvedTarget, mod);
      if (
        existing &&
        existing.version === mod.version &&
        existing.sha256 === mod.sha256 &&
        (await fileExists(destPath)) &&
        (await computeFileSha256(destPath)) === mod.sha256
      ) {
        skipped.push(mod.id);
        continue;
      }

      const { sourcePath } = verifiedSources.get(mod.id);
      await copyFile(sourcePath, destPath);
      state.installed[mod.id] = {
        id: mod.id,
        version: mod.version,
        file: path.basename(mod.file),
        sha256: mod.sha256,
        installed_at: existing?.installed_at ?? nowIso,
        updated_at: nowIso
      };
      installedNow.push(mod.id);
    }

    await this.writeState(resolvedTarget, state);

    return {
      action: "install",
      requested: modId,
      target: resolvedTarget,
      server_version: serverVersion ?? null,
      resolved_order: plan.map((m) => m.id),
      installed: installedNow,
      skipped
    };
  }

  async update(modId, { targetDir, serverVersion } = {}) {
    if (!targetDir) {
      throw new Error("Missing required option: --target <dir>");
    }
    const resolvedTarget = path.resolve(targetDir);
    const catalog = await this.loadCatalog();
    const state = await this.readState(resolvedTarget);

    const existing = state.installed[modId];
    if (!existing) {
      throw new Error(`Mod "${modId}" is not installed in ${resolvedTarget}. Run 'install' first.`);
    }

    const plan = this.resolveDependencies(catalog, modId);

    if (serverVersion) {
      for (const mod of plan) {
        if (!isVersionCompatible(serverVersion, mod.min_server_version)) {
          throw new Error(
            `Mod "${mod.id}" requires server version >= ${mod.min_server_version}, but target server is ${serverVersion}.`
          );
        }
      }
    }

    const verifiedSources = new Map();
    for (const mod of plan) {
      const verified = await this.verifyModSource(mod);
      verifiedSources.set(mod.id, verified);
    }

    const nowIso = new Date().toISOString();
    const updatedMods = [];

    for (const mod of plan) {
      const destPath = this.resolveTargetFilePath(resolvedTarget, mod);
      const { sourcePath } = verifiedSources.get(mod.id);
      const prev = state.installed[mod.id];

      await copyFile(sourcePath, destPath);
      state.installed[mod.id] = {
        id: mod.id,
        version: mod.version,
        file: path.basename(mod.file),
        sha256: mod.sha256,
        installed_at: prev?.installed_at ?? nowIso,
        updated_at: nowIso
      };
      updatedMods.push({
        id: mod.id,
        previous_version: prev?.version ?? null,
        version: mod.version
      });
    }

    await this.writeState(resolvedTarget, state);

    const targetMod = catalog.mods.find((m) => m.id === modId);
    return {
      action: "update",
      id: modId,
      target: resolvedTarget,
      previous_version: existing.version,
      version: targetMod.version,
      changed: existing.version !== targetMod.version || existing.sha256 !== targetMod.sha256,
      updated: updatedMods
    };
  }

  async remove(modId, { targetDir, force = false } = {}) {
    if (!targetDir) {
      throw new Error("Missing required option: --target <dir>");
    }
    const resolvedTarget = path.resolve(targetDir);
    const catalog = await this.loadCatalog();
    const state = await this.readState(resolvedTarget);

    const existing = state.installed[modId];
    if (!existing) {
      throw new Error(`Mod "${modId}" is not installed in ${resolvedTarget}.`);
    }

    if (!force) {
      const dependents = catalog.mods
        .filter((m) => m.id !== modId && state.installed[m.id] && m.dependencies.includes(modId))
        .map((m) => m.id);
      if (dependents.length > 0) {
        throw new Error(
          `Cannot remove "${modId}": required by installed mod(s): ${dependents.join(", ")}. Use --force to override.`
        );
      }
    }

    const filePath = path.join(resolvedTarget, existing.file);
    if (await fileExists(filePath)) {
      await rm(filePath, { force: true });
    }
    delete state.installed[modId];
    await this.writeState(resolvedTarget, state);

    return {
      action: "remove",
      id: modId,
      removed_file: existing.file,
      target: resolvedTarget
    };
  }

  async verify({ targetDir } = {}) {
    const catalog = await this.loadCatalog();
    const catalogResults = [];
    let allOk = true;

    for (const mod of catalog.mods) {
      const sourcePath = this.resolveSourcePath(mod);
      if (!(await fileExists(sourcePath))) {
        allOk = false;
        catalogResults.push({
          id: mod.id,
          file: mod.file,
          ok: false,
          reason: "missing_file",
          expected_sha256: mod.sha256,
          actual_sha256: null
        });
        continue;
      }
      const actualSha = await computeFileSha256(sourcePath);
      const ok = actualSha === mod.sha256;
      if (!ok) allOk = false;
      catalogResults.push({
        id: mod.id,
        file: mod.file,
        ok,
        reason: ok ? "ok" : "checksum_mismatch",
        expected_sha256: mod.sha256,
        actual_sha256: actualSha
      });
    }

    const installedResults = [];
    if (targetDir) {
      const resolvedTarget = path.resolve(targetDir);
      const state = await this.readState(resolvedTarget);
      for (const [id, entry] of Object.entries(state.installed)) {
        const destPath = path.join(resolvedTarget, entry.file);
        if (!(await fileExists(destPath))) {
          allOk = false;
          installedResults.push({
            id,
            file: entry.file,
            ok: false,
            reason: "missing_file",
            expected_sha256: entry.sha256,
            actual_sha256: null
          });
          continue;
        }
        const actualSha = await computeFileSha256(destPath);
        const ok = actualSha === entry.sha256;
        if (!ok) allOk = false;
        installedResults.push({
          id,
          file: entry.file,
          ok,
          reason: ok ? "ok" : "checksum_mismatch",
          expected_sha256: entry.sha256,
          actual_sha256: actualSha
        });
      }
    }

    return {
      ok: allOk,
      catalog: catalogResults,
      installed: installedResults,
      target: targetDir ? path.resolve(targetDir) : null
    };
  }
}
