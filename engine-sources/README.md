# Render-engine corresponding source

InfinisX installs the render engine on first start
(`scripts/build-engine.mjs`) and runs it as a separate program on the user's
PC (local web API on 127.0.0.1; the whole interface is described in
[INTERFACE.md](INTERFACE.md)). This folder and the
[releases](https://github.com/crackvenom/infinisx-open/releases) hold the
complete source of every free-software part of that engine, for each
InfinisX release, including the changes InfinisX makes.

## InfinisX 1.1.0-beta.48 / 1.2.0-alt.15 and later (2026-11-29)

| Component | Exact version | Licence | Changed by InfinisX? | Source |
| :--- | :--- | :--- | :--- | :--- |
| Forge Neo (Haoming02/sd-webui-forge-classic) | commit `c21fa928cc08f2662fbcaedf3389858e7cf4a16f` | GNU AGPL-3.0 | **Yes, at install** (see below) | release asset `forge-neo-c21fa92-infinisx.zip`: the engine exactly as InfinisX installs it, changes made. Unchanged upstream: https://github.com/Haoming02/sd-webui-forge-classic/tree/c21fa928cc08f2662fbcaedf3389858e7cf4a16f |
| Forge Couple (Haoming02) | commit `c7884e81623d7fcbf4c92e3aea14ced8b5b6aa74` | GNU GPL-3.0 | No | release asset `sd-forge-couple-c7884e8.zip`; also inside the Forge Neo asset at `extensions/sd-forge-couple` |
| InfinisX Flux ControlNet | `engine-ext/infinisx-flux-controlnet/` (see its VERSION file) | GNU AGPL-3.0 | InfinisX's own | this folder; also inside the Forge Neo asset |
| InfinisX Video | `engine-ext/infinisx-video/` (see its VERSION file) | GNU AGPL-3.0 | InfinisX's own | this folder; also inside the Forge Neo asset |
| Install script | `scripts/build-engine.mjs` | GNU AGPL-3.0 | InfinisX's own | this folder |

SHA-256 of the release assets: [SHA256SUMS.txt](SHA256SUMS.txt).

ADetailer is no longer installed (since 2026-10-29); an update removes it.
`scripts/adetailer-v26.2.0-infinisx.files.json` is the list of files the
install script uses to recognise the copy InfinisX itself once installed,
so that it never removes a user's own ADetailer.

### What InfinisX changes in Forge Neo

`scripts/build-engine.mjs` makes these changes when it installs the engine
(function `removeRestrictedCode`). The installed engine says so itself: the
same list, with the date of the change, is in `INFINISX_CHANGES.txt` at the
top of the engine and in
`extensions-builtin/forge_legacy_preprocessors/INFINISX_REMOVED.txt`.

- Removes, from `extensions-builtin/forge_legacy_preprocessors/annotator/`,
  the folders `openpose`, `pidinet`, `leres`, `mmpkg`, `uniformer` and the
  file `depth_anything_v2.py`. Their code or the models they download are
  licensed for non-commercial or research use only, and InfinisX never
  calls them.
- Edits `extensions-builtin/sd_forge_controlnet/lib_controlnet/controlnet_ui/openpose_editor.py`
  so the engine starts without the removed `openpose` folder, and
  `extensions-builtin/forge_legacy_preprocessors/legacy_preprocessors/preprocessor.py`
  so the InsightFace `antelopev2` models (non-commercial) are not
  downloaded. Each changed line carries a comment starting `# InfinisX`.
- Adds Forge Couple and InfinisX's two extensions under `extensions/`.

Nothing else in Forge Neo is changed. The engine then installs its own
Python packages from PyPI on first start (`requirements.txt` in the
engine); InfinisX does not host or change those packages, and each carries
its own licence.

## InfinisX 1.1.0-beta.47 / 1.2.0-alt.14 (2026-11-28)

The same engine as above without the `INFINISX_CHANGES.txt` notice at the
top of the engine (the list was in `INFINISX_REMOVED.txt` only).

## InfinisX 1.1.0-beta.19 (2026-10-29)

| Component | Exact version | Licence | Changed by InfinisX? | Source |
| :--- | :--- | :--- | :--- | :--- |
| Forge Neo (Haoming02/sd-webui-forge-classic) | commit `c21fa928cc08f2662fbcaedf3389858e7cf4a16f` | GNU AGPL-3.0 | No (launch options and settings only) | upstream: https://github.com/Haoming02/sd-webui-forge-classic/tree/c21fa928cc08f2662fbcaedf3389858e7cf4a16f |
| ADetailer (Bing-su) | tag `v26.2.0` | GNU AGPL-3.0 | **Yes**: two one-line compatibility fixes (2026-09-29), `adetailer-infinisx.patch` | release assets `adetailer-v26.2.0.zip` (original) and `adetailer-v26.2.0-infinisx-patched.zip` |
| Forge Couple (Haoming02) | commit `c7884e81623d7fcbf4c92e3aea14ced8b5b6aa74` | GNU GPL-3.0 | No | release asset `sd-forge-couple-c7884e8.zip` |
| InfinisX Flux ControlNet | `infinisx-flux-controlnet/` (VERSION 2026-10-29.1) | GNU AGPL-3.0 | InfinisX's own | this folder |
| Install script | `build-engine.mjs` (now `scripts/build-engine.mjs`) | — | InfinisX's own | this folder |

The unchanged Forge Neo archive is no longer attached to that release
(removed 2026-11-29: it holds annotator code licensed for non-commercial
use only, which InfinisX does not host). Its source is the upstream commit
linked above. SHA-256 of the release assets:

```
b24ddf238ea31de24df5d36333cd8b2cd565109e785fe72f6cb7d5c36c3b1c25  adetailer-v26.2.0.zip
01a805e197aac8d32f19cc7f8ffea0104e5dfbd5d848431b74dae67c35cb5c63  adetailer-v26.2.0-infinisx-patched.zip
0beaff9d5c86c8bf5d0ea0fd759a0472b9ca65ab9337fc1e1f05effb76fe57f0  sd-forge-couple-c7884e8.zip
```

## Rebuilding the engine yourself

The published sources run as they stand (Windows 10 or later, Node.js 20+):

```
git clone https://github.com/crackvenom/infinisx-open
cd infinisx-open/engine-sources
node scripts/build-engine.mjs
```

This creates `engine-sources/engine/`: a portable CPython 3.13.15
(python-build-standalone `20260901`, SHA-256 checked) in `python/`, and in
`renderer/` Forge Neo at the commit above with the changes listed above,
Forge Couple and the two extensions from `engine-ext/`. It then lets Forge
Neo install PyTorch and its Python packages (about 5 GB). Add
`--no-prepare` to stop before that step; `renderer/` is then the same
source as the release asset `forge-neo-c21fa92-infinisx.zip`.

To run the engine, in `renderer/`: `..\python\python.exe launch.py --api`.
The engine is fully usable on its own, without InfinisX, from Forge Neo's
own browser interface or any other client of its web API.

For 1.1.0-beta.19, also ADetailer `v26.2.0` with `adetailer-infinisx.patch`
applied, in `renderer/extensions/adetailer`.
