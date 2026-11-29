# How InfinisX and the render engine talk to each other

InfinisX (the application) and the render engine (Forge Neo and its
extensions) are two programs. This page describes the whole interface
between them, so that anyone can use the engine with another client, or
check what the application relies on.

## The interface

- The engine runs as its own process, started with Forge Neo's own
  command-line options (`--api`, `--port`, the model folder options).
- The application talks to it only over HTTP on `127.0.0.1`, with JSON
  requests and JSON replies. Pictures travel as base64 PNG inside the JSON.
- Nothing else is shared while the two run: no code, no memory, no Python
  objects. Before it starts the engine it installed, the application sets
  it up the way an administrator would (the engine's settings file, and its
  own two extensions when an update brings newer ones).

Every address the application calls is part of Forge Neo's own web API or of
the ControlNet extension that ships inside Forge Neo. Any other program can
call the same addresses.

| Purpose | Address |
| :--- | :--- |
| Render | `POST /sdapi/v1/img2img`, `POST /sdapi/v1/txt2img` |
| Progress, stop | `GET /sdapi/v1/progress`, `POST /sdapi/v1/interrupt` |
| Settings, model switch | `GET` / `POST /sdapi/v1/options`, `POST /sdapi/v1/unload-checkpoint` |
| Lists of what is installed | `/sdapi/v1/sd-models`, `/loras`, `/sd-vae`, `/sd-modules`, `/embeddings`, `/upscalers`, `/samplers`, `/schedulers`, `/scripts` |
| Rescan model folders | `POST /sdapi/v1/refresh-checkpoints`, `POST /sdapi/v1/refresh-loras` |
| Upscale one picture | `POST /sdapi/v1/extra-single-image` |
| Memory report | `GET /sdapi/v1/memory` |
| ControlNet (built into Forge Neo) | `/controlnet/model_list`, `/controlnet/control_types`, `POST /controlnet/detect` |

Extensions are addressed the way Forge Neo's API defines for every client:
the `alwayson_scripts` field of a render request, keyed by the extension's
name, with a plain list of values.

## InfinisX's two extensions add no addresses

`engine-ext/infinisx-flux-controlnet` and `engine-ext/infinisx-video` run
inside the engine, use the engine's internals, and are licensed under the
GNU AGPL-3.0 like the engine. Neither one adds a web address, and neither
one is called by name from the application.

- **Flux ControlNet** registers one more ControlNet model type with Forge
  Neo's ControlNet extension. A client asks for it by naming a Flux
  ControlNet file as the model of an ordinary ControlNet unit.
- **InfinisX Video** changes how the engine behaves during a video render
  made through the API by any client: it skips the engine's own unsaved MP4
  copy when the request says not to save, and frees the first Wan 2.2 model
  before the second loads.

Both work the same for any client that sends the same ordinary API request.

## The engine without InfinisX, and InfinisX without this engine

- The engine is complete on its own. Start it with
  `python launch.py --api` and use Forge Neo's own interface in a browser,
  or any other API client. [examples/render.mjs](examples/render.mjs) is a
  complete one: it sends a prompt and saves the picture, and shares
  nothing with InfinisX.
- InfinisX also runs against an unchanged Forge Neo that the user installed
  themselves (for example with Stability Matrix). It starts that copy with
  the same command-line options and sends the same requests. It never
  copies its extensions into, or changes, a Forge that it did not install.
- InfinisX does not check the engine's files. A user may change the engine
  InfinisX installed, or replace it, and InfinisX keeps working as long as
  the web API answers. (InfinisX replaces its own two extension folders only
  when an InfinisX update carries a newer version of them.)
