#!/usr/bin/env node
// A minimal client for the render engine: Forge Neo's own web API.
//
// The engine InfinisX installs is an ordinary program that any client can
// use. This script shares nothing with InfinisX; it sends a prompt and saves
// the picture.
//
//   1. Start the engine, in renderer/:  ..\python\python.exe launch.py --api
//   2. node examples/render.mjs "a lighthouse at dusk, ink drawing"
//
// Node.js 20 or later, no packages. ENGINE_URL overrides the address.
// Public domain (CC0 1.0): use it however you like.
import { writeFile } from "node:fs/promises";

const ENGINE = process.env.ENGINE_URL ?? "http://127.0.0.1:7860";
const prompt = process.argv[2] ?? "a lighthouse at dusk, ink drawing";

const res = await fetch(`${ENGINE}/sdapi/v1/txt2img`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ prompt, steps: 20, width: 768, height: 768 }),
});
if (!res.ok) throw new Error(`The engine answered ${res.status}: ${await res.text()}`);
const { images } = await res.json();
await writeFile("render.png", Buffer.from(images[0], "base64"));
console.log("Saved render.png");
