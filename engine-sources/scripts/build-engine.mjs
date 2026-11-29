#!/usr/bin/env node
/**
 * Build the bundled render engine: `engine/` next to the app.
 *
 *   engine/python/   portable CPython 3.13 (python-build-standalone, install_only)
 *   engine/renderer/ Forge Neo source (Haoming02/sd-webui-forge-classic), pinned commit
 *   engine/renderer/extensions/adetailer/  ADetailer, pinned (Fix-ups)
 *   engine/engine.json  what was installed and when
 *
 * Forge's own `prepare_environment()` installs torch + gradio + requirements
 * into the portable Python the first time it runs, so this script only has
 * to put a Python and the source in place, then run launch.py once with
 * `--exit`. No Stability Matrix, no git, no system Python.
 *
 * Usage:  node scripts/build-engine.mjs            (full build, resumable)
 *         node scripts/build-engine.mjs --no-prepare   (skip the 5 GB pip step)
 *
 * Windows only for now (the installer target). Needs `tar` (ships with
 * Windows 10+) to unpack the downloads.
 *
 * Copyright (C) 2026 Hawktagon LLC. This script is free software: you can
 * redistribute it and/or modify it under the terms of the GNU Affero General
 * Public License, version 3, as published by the Free Software Foundation
 * (the engine's own licence; the text is engine-ext/infinisx-video/LICENSE).
 * It is distributed WITHOUT ANY WARRANTY. It holds a few lines of Forge Neo
 * (AGPL-3.0) as the text it looks for when it changes two of the engine's
 * files; every change it makes is marked "InfinisX" in the changed file.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Published with each release: github.com/crackvenom/infinisx-open (engine-sources).
 */
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The desktop app puts the engine in LocalAppData (INFINISX_ENGINE_DIR), else
// in its writable home (INFINISX_HOME); dev uses the repo.
const ENGINE = process.env.INFINISX_ENGINE_DIR || path.join(process.env.INFINISX_HOME || ROOT, "engine");
const PY_DIR = path.join(ENGINE, "python");
const FORGE_DIR = path.join(ENGINE, "renderer");
const DL = path.join(ENGINE, "downloads");
const MANIFEST = path.join(ENGINE, "engine.json");

// Every install gets the engine InfinisX was tested on (audit 2026-10-14:
// the moving `neo` branch and "latest" Python gave two installs of one
// InfinisX build different engines). Upgrading = change these and re-test.
// Forge Neo: the commit in use since 2026-09-22 (read from that download's
// zip comment). GitHub's zip bytes are not guaranteed stable, so the check
// is the commit GitHub stamps in the zip, not a file hash.
const FORGE_SHA = "c21fa928cc08f2662fbcaedf3389858e7cf4a16f";
const FORGE_ZIP = `https://github.com/Haoming02/sd-webui-forge-classic/archive/${FORGE_SHA}.zip`;
// ADetailer (AGPL-3.0, Bing-su/adetailer) makes the Fix-ups real: it finds
// each face / hand after the render and repaints it. Pinned to a release tag
// so every install gets the same code (launch handoff: pin every revision).
// Forge Couple (GPL-3.0, Haoming02 — the Forge Neo author): regional
// prompts, one prompt line per area of the picture. Pure Python, no
// installer. Pinned to a commit (launch handoff: pin every revision).
const COUPLE_SHA = "c7884e81623d7fcbf4c92e3aea14ced8b5b6aa74";
const COUPLE_ZIP = `https://github.com/Haoming02/sd-forge-couple/archive/${COUPLE_SHA}.zip`;
// Portable CPython 3.13 (Forge Neo checks for 3.13: modules/launch_utils.py),
// a fixed release asset with its SHA-256 — an uploaded file, so it never changes.
const PY_RELEASE = "20260901";
const PY_NAME = "cpython-3.13.15+20260901-x86_64-pc-windows-msvc-install_only_stripped.tar.gz";
const PY_URL = `https://github.com/astral-sh/python-build-standalone/releases/download/${PY_RELEASE}/${encodeURIComponent(PY_NAME)}`;
const PY_SHA256 = "63d263ab0162f34a241a56dc5b283c22d6e131f5516117e6a921350c69ba7d4f";

const noPrepare = process.argv.includes("--no-prepare");
// Windows' own bsdtar: Git's GNU tar reads "F:\..." as a remote host.
const TAR = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

const log = (...a) => console.log("[engine]", ...a);

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function download(url, dest) {
  if (await exists(dest)) {
    log("already downloaded", path.basename(dest));
    return;
  }
  log("downloading", url);
  const res = await fetch(url, { headers: { "User-Agent": "InfinisX-engine-builder" } });
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  const tmp = dest + ".part";
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  await fs.rename(tmp, dest);
  const { size } = await fs.stat(dest);
  log(`saved ${path.basename(dest)} (${(size / 1e6).toFixed(1)} MB)`);
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    log("$", cmd, args.join(" "));
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });
}

async function sha256Of(file) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}

/** A downloaded file that is not the pinned one is deleted, so a rerun fetches it again. */
async function verifySha256(file, want) {
  const got = await sha256Of(file);
  if (got !== want) {
    await fs.rm(file, { force: true });
    throw new Error(`${path.basename(file)}: SHA-256 ${got}, expected ${want} — download removed; run again`);
  }
}

/** The commit GitHub stamps in an archive zip's comment (end-of-central-directory record). */
async function zipCommit(file) {
  const fh = await fs.open(file, "r");
  try {
    const { size } = await fh.stat();
    const len = Math.min(size, 65_557);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    for (let i = len - 22; i >= 0; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) return buf.toString("latin1", i + 22, i + 22 + buf.readUInt16LE(i + 20)).trim();
    }
    return "";
  } finally {
    await fh.close();
  }
}

async function installPython(manifest) {
  if (await exists(path.join(PY_DIR, "python.exe"))) {
    log("python already in place");
    return;
  }
  const tgz = path.join(DL, PY_NAME);
  await download(PY_URL, tgz);
  await verifySha256(tgz, PY_SHA256);
  // The tarball has a single top-level `python/` folder.
  await run(TAR, ["-xzf", tgz, "-C", ENGINE]);
  if (!(await exists(path.join(PY_DIR, "python.exe")))) throw new Error("python.exe missing after extract");
  manifest.python = { release: PY_RELEASE, asset: PY_NAME, sha256: PY_SHA256 };
}

async function installForge(manifest) {
  if (await exists(path.join(FORGE_DIR, "launch.py"))) {
    log("forge already in place");
    return;
  }
  const zip = path.join(DL, `forge-neo-${FORGE_SHA.slice(0, 7)}.zip`);
  await download(FORGE_ZIP, zip);
  const commit = await zipCommit(zip);
  if (commit !== FORGE_SHA) {
    await fs.rm(zip, { force: true });
    throw new Error(`Forge download is commit "${commit}", expected ${FORGE_SHA} — removed; run again`);
  }
  // Extracts to sd-webui-forge-classic-<sha>/; rename to renderer/.
  await run(TAR, ["-xf", zip, "-C", ENGINE]);
  await fs.rename(path.join(ENGINE, `sd-webui-forge-classic-${FORGE_SHA}`), FORGE_DIR);
  manifest.forge = { commit: FORGE_SHA, source: FORGE_ZIP, fetched: new Date().toISOString() };
}

/**
 * ADetailer is no longer part of InfinisX's engine (licence audit 2026-10-29):
 * its detector, Ultralytics, is AGPL and its maker claims closed products need
 * a commercial licence. Face and hand fix-ups now use InfinisX's own pose reader
 * (scripts/pose.py, DWPose Apache-2.0). An ADetailer that InfinisX installed is
 * removed — recognised by InfinisX's own markers, so a user's ADetailer in their
 * own Forge is never touched — and Ultralytics is uninstalled from the bundled
 * Python.
 */
async function removeOwnADetailer(manifest) {
  const dest = path.join(FORGE_DIR, "extensions", "adetailer");
  // Only InfinisX's own, unchanged install: every file equal to the copy InfinisX
  // installed (scripts/adetailer-v26.2.0-infinisx.files.json), nothing else added
  // but __pycache__ and InfinisX's notice. An edited or user-installed ADetailer stays.
  if (await exists(dest)) {
    const list = JSON.parse(await fs.readFile(path.join(ROOT, "scripts", "adetailer-v26.2.0-infinisx.files.json"), "utf8")).files;
    const sha = async (f) => createHash("sha256").update(await fs.readFile(f)).digest("hex");
    let unchanged = true;
    for (const [rel, hash] of Object.entries(list)) {
      const f = path.join(dest, ...rel.split("/"));
      if (!(await exists(f)) || (await sha(f)) !== hash) {
        unchanged = false;
        break;
      }
    }
    const walk = async (dir, base = "") => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        if (e.name === "__pycache__") continue;
        const rel = base ? `${base}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(path.join(dir, e.name), rel);
        else if (!(rel in list) && rel !== "INFINISX_MODIFICATIONS.txt") unchanged = false;
      }
    };
    if (unchanged) await walk(dest);
    if (unchanged) {
      await fs.rm(dest, { recursive: true, force: true });
      log("removed InfinisX's ADetailer (no longer used)");
    } else {
      log("left an ADetailer that is not InfinisX's unchanged install");
    }
  }
  // Ultralytics only when nothing left in the engine's extensions still uses it.
  const python = path.join(PY_DIR, "python.exe");
  const extDir = path.join(FORGE_DIR, "extensions");
  let stillNeeded = false;
  const scan = async (dir) => {
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (stillNeeded || e.name === "__pycache__" || e.name === ".git") continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await scan(p);
      else if (/\.(py|txt|toml|cfg)$/i.test(e.name) && (await fs.readFile(p, "utf8").catch(() => "")).toLowerCase().includes("ultralytics")) stillNeeded = true;
    }
  };
  await scan(extDir);
  if (stillNeeded) log("kept Ultralytics: an extension in the engine still uses it");
  else if (await exists(python)) await run(python, ["-m", "pip", "uninstall", "-y", "ultralytics", "ultralytics-thop", "ultralytics-platform"]).catch(() => undefined);
  manifest.adetailer = { removed: new Date().toISOString(), why: "Fix-ups use InfinisX's own pose reader; Ultralytics (AGPL, commercial-licence claim) no longer installed" };
}

/**
 * Restricted code inside Forge Neo's legacy annotators (docs/compliance/
 * engine-file-licences.md): CMU OpenPose (non-commercial), PiDiNet (research),
 * LeReS / BoostingMonocularDepth (academic), NVIDIA StyleGAN2 ops in mmpkg
 * (non-commercial) and UniFormer, which needs them. InfinisX never asks for any
 * of them (src/lib/licences.ts). The ControlNet pose editor imports the openpose
 * folder at start, so that one import is made optional (marked "InfinisX").
 * ON since 2026-10-29: start test passed on the founder's PC (engine started in 10.9 s, no errors;
 * Guide lineart, Depth V1 and the Pose guide with InfinisX's skeleton all rendered). Off only with
 * INFINISX_KEEP_ANNOTATORS=1.
 */
const RESTRICTED_ANNOTATORS = ["openpose", "pidinet", "leres", "mmpkg", "uniformer"];
/**
 * Loose files under annotator/ with the same problem (audit 2026-11-02 A3):
 * depth_anything_v2.py downloads Depth Anything V2 Large (CC-BY-NC-4.0) on
 * first use. The preprocessor imports it lazily, so removing the file only
 * breaks that one (blocked) module.
 */
const RESTRICTED_FILES = ["depth_anything_v2.py"];
/**
 * Bump when the clean-up list grows: an installed engine whose engine.json
 * records an older `cleaned.version` is cleaned again at app start
 * (src/lib/server/engine.ts maintainBundledEngine reads the same number).
 *   1 — 2026-10-29: the five annotator folders + the pose-editor import patch
 *   2 — 2026-11-02: + annotator/depth_anything_v2.py, InsightFace antelopev2 downloader disabled
 *   3 — 2026-11-29: + the dated change notice at the top of the engine (INFINISX_CHANGES.txt)
 */
const CLEAN_VERSION = 3;
const cleanEngine = process.env.INFINISX_KEEP_ANNOTATORS !== "1";

/**
 * The InsightFace antelopev2 downloader (legacy_preprocessors/preprocessor.py,
 * InsightFaceModel.install_antelopev2): the models are licensed for
 * non-commercial research only. The method is made to refuse (marked
 * "InfinisX") instead of fetching; the class and its callers stay importable.
 */
async function disableInsightFaceDownloader(preprocessorPy) {
  const text = await fs.readFile(preprocessorPy, "utf8").catch(() => null);
  if (!text) return false;
  const marker = "# InfinisX: antelopev2 (InsightFace) is non-commercial";
  if (text.includes(marker)) return true;
  const from = '    def install_antelopev2(self):\n        """insightface\'s github release on antelopev2 model is down. Downloading\n        from huggingface mirror."""\n';
  if (!text.includes(from)) return false;
  const to = from + `        raise RuntimeError("InfinisX: InsightFace's antelopev2 face models are licensed for non-commercial research only and are not downloaded.")  ${marker} (changed by InfinisX, 2026-11-02)\n`;
  await fs.writeFile(preprocessorPy, text.replace(from, to));
  return true;
}

async function removeRestrictedCode(manifest) {
  if (!cleanEngine) return;
  const pre = path.join(FORGE_DIR, "extensions-builtin", "forge_legacy_preprocessors");
  const removed = [];
  for (const name of RESTRICTED_ANNOTATORS) {
    const dir = path.join(pre, "annotator", name);
    if (await exists(dir)) {
      await fs.rm(dir, { recursive: true, force: true });
      removed.push(`annotator/${name}`);
    }
  }
  for (const name of RESTRICTED_FILES) {
    const file = path.join(pre, "annotator", name);
    if (await exists(file)) {
      await fs.rm(file, { force: true });
      removed.push(`annotator/${name}`);
    }
  }
  const editor = path.join(FORGE_DIR, "extensions-builtin", "sd_forge_controlnet", "lib_controlnet", "controlnet_ui", "openpose_editor.py");
  const from = "from annotator.openpose import decode_json_as_poses, draw_poses\nfrom annotator.openpose.animalpose import draw_animalposes\n";
  const to = "try:  # InfinisX: annotator/openpose removed (CMU non-commercial licence); changed by InfinisX, 2026-10-29\n    from annotator.openpose import decode_json_as_poses, draw_poses\n    from annotator.openpose.animalpose import draw_animalposes\nexcept ImportError:  # InfinisX\n    decode_json_as_poses = draw_poses = draw_animalposes = None  # InfinisX\n";
  const text = await fs.readFile(editor, "utf8").catch(() => null);
  if (text && text.includes(from)) await fs.writeFile(editor, text.replace(from, to));
  const preprocessorPy = path.join(pre, "legacy_preprocessors", "preprocessor.py");
  const insightDisabled = await disableInsightFaceDownloader(preprocessorPy);
  if (!insightDisabled) log("warning: InsightFace antelopev2 downloader not found in", preprocessorPy);
  const patched = ["sd_forge_controlnet/lib_controlnet/controlnet_ui/openpose_editor.py", ...(insightDisabled ? ["forge_legacy_preprocessors/legacy_preprocessors/preprocessor.py"] : [])];
  // The day this copy was first changed (AGPL-3.0 section 5(a): a changed copy
  // says that it was changed, and when). Kept across later clean-up runs.
  const changedOn = manifest.cleaned?.changedOn ?? manifest.cleaned?.at?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
  if (removed.length || insightDisabled) {
    const notice = [
        `This copy of Forge Neo was changed by InfinisX (Hawktagon LLC) on ${changedOn}, when InfinisX installed it.`,
        `Forge Neo is licensed under the GNU AGPL-3.0, and this changed copy stays under that licence. Unchanged source: https://github.com/Haoming02/sd-webui-forge-classic (commit ${FORGE_SHA}).`,
        "Source of this changed copy, and of the script that makes the changes: https://github.com/crackvenom/infinisx-open (engine-sources).",
        "",
        "Removed (licence audits 2026-10-29, 2026-11-02): code whose licence does not allow commercial use, or that downloads such weights.",
        ...[...RESTRICTED_ANNOTATORS.map((n) => `annotator/${n}`), ...RESTRICTED_FILES.map((n) => `annotator/${n}`)].map((r) => "  " + r),
        "Removed paths are under extensions-builtin/forge_legacy_preprocessors/.",
        "Changed 2026-10-29 (marked InfinisX): extensions-builtin/sd_forge_controlnet/lib_controlnet/controlnet_ui/openpose_editor.py — the openpose import is optional.",
        "Changed 2026-11-02 (marked InfinisX): extensions-builtin/forge_legacy_preprocessors/legacy_preprocessors/preprocessor.py — InsightFaceModel.install_antelopev2 refuses instead of downloading (antelopev2 is non-commercial).",
        "Added, each under its own licence: extensions/sd-forge-couple (Forge Couple, GPL-3.0, unchanged), extensions/infinisx-flux-controlnet and extensions/infinisx-video (by InfinisX, AGPL-3.0).",
        "",
      ].join("\n");
    await fs.writeFile(path.join(pre, "INFINISX_REMOVED.txt"), notice);
    // The same notice at the top of the engine, where it is seen first.
    await fs.writeFile(path.join(FORGE_DIR, "INFINISX_CHANGES.txt"), notice);
    if (removed.length) log("removed restricted annotator code:", removed.join(", "));
  }
  manifest.cleaned = {
    version: CLEAN_VERSION,
    changedOn,
    removed: [...RESTRICTED_ANNOTATORS.map((n) => `annotator/${n}`), ...RESTRICTED_FILES.map((n) => `annotator/${n}`)],
    patched,
    at: new Date().toISOString(),
  };
}

async function installForgeCouple(manifest) {
  const dest = path.join(FORGE_DIR, "extensions", "sd-forge-couple");
  if (await exists(path.join(dest, "scripts", "forge_couple.py"))) {
    log("forge couple already in place");
    return;
  }
  const zip = path.join(DL, `sd-forge-couple-${COUPLE_SHA.slice(0, 7)}.zip`);
  await download(COUPLE_ZIP, zip);
  await run(TAR, ["-xf", zip, "-C", path.join(FORGE_DIR, "extensions")]);
  // Extracts to sd-forge-couple-<sha>/.
  await fs.rename(path.join(FORGE_DIR, "extensions", `sd-forge-couple-${COUPLE_SHA}`), dest);
  manifest.forgeCouple = { commit: COUPLE_SHA, source: COUPLE_ZIP, license: "GPL-3.0", fetched: new Date().toISOString() };
}

/**
 * InfinisX's own engine extensions (engine-ext/, AGPL-3.0 like the engine):
 * the Flux ControlNet (2026-10-22). Copied on every build, tests left out, so
 * a newer one replaces the old; the app also tops an existing engine up at
 * start (lib/server/engine.ts syncInfinisxExtensions).
 */
async function installInfinisxExtensions(manifest) {
  const src = path.join(ROOT, "engine-ext");
  if (!(await exists(src))) return;
  for (const name of await fs.readdir(src)) {
    const from = path.join(src, name);
    if (!(await fs.stat(from)).isDirectory()) continue;
    const dest = path.join(FORGE_DIR, "extensions", name);
    await fs.rm(dest, { recursive: true, force: true });
    await fs.cp(from, dest, { recursive: true, filter: (p) => !/[\\/](tests|__pycache__)([\\/]|$)/.test(p.slice(from.length)) });
    const version = (await fs.readFile(path.join(from, "VERSION"), "utf8").catch(() => "")).trim();
    (manifest.infinisxExtensions ??= {})[name] = { version, license: "AGPL-3.0", installed: new Date().toISOString() };
    log("installed", name, version);
  }
}

/**
 * Let Forge install its own dependencies into the portable Python. `--exit`
 * stops it right after prepare_environment(). Gradio must be present for the
 * API even though we never show its UI. --skip-torch-cuda-test keeps the
 * build machine-independent (the real launch checks the GPU).
 */
async function prepare(manifest) {
  const python = path.join(PY_DIR, "python.exe");
  await run(python, ["-m", "pip", "install", "--upgrade", "pip", "--quiet"], { cwd: FORGE_DIR });
  await run(
    python,
    ["launch.py", "--skip-python-version-check", "--skip-torch-cuda-test", "--exit"],
    { cwd: FORGE_DIR, env: { ...process.env, PYTHONUNBUFFERED: "1", PIP_DISABLE_PIP_VERSION_CHECK: "1" } },
  );
  manifest.prepared = new Date().toISOString();
}

async function main() {
  await fs.mkdir(DL, { recursive: true });
  const manifest = (await exists(MANIFEST)) ? JSON.parse(await fs.readFile(MANIFEST, "utf8")) : {};
  if (process.argv.includes("--clean-only")) {
    // Testing the cleaned engine on an installed engine without touching anything else.
    await removeRestrictedCode(manifest);
    await fs.writeFile(MANIFEST, JSON.stringify(manifest, null, 2));
    return;
  }
  if (process.argv.includes("--maintain")) {
    // An installed engine, at app start (src/lib/server/engine.ts): only the clean-up steps.
    await removeOwnADetailer(manifest);
    await removeRestrictedCode(manifest);
    await fs.writeFile(MANIFEST, JSON.stringify(manifest, null, 2));
    return;
  }
  await installPython(manifest);
  await installForge(manifest);
  await removeOwnADetailer(manifest);
  await installForgeCouple(manifest);
  await removeRestrictedCode(manifest);
  await installInfinisxExtensions(manifest);
  await fs.writeFile(MANIFEST, JSON.stringify(manifest, null, 2));
  if (noPrepare) {
    log("skipping prepare (--no-prepare)");
  } else {
    await prepare(manifest);
    await fs.writeFile(MANIFEST, JSON.stringify(manifest, null, 2));
    // The app starts a prepared engine with --skip-prepare-environment only
    // when this marker exists (src/lib/server/engine.ts PREPARED_MARKER).
    await fs.writeFile(path.join(ENGINE, "prepared.ok"), `${manifest.prepared}\n`);
  }
  log("done →", ENGINE);
}

main().catch((e) => {
  console.error("[engine] FAILED:", e.message);
  process.exit(1);
});
