# InfinisX — video renders through the API (Animate, Wan 2.2 image-to-video).
#
# 1. No engine copy of the clip.
# Forge Neo writes an MP4 of every video render with FFmpeg
# (modules/images.py save_video, called from processing.py whenever a Wan
# model makes more than one frame), even for API requests that asked not to
# save anything. For InfinisX that copy is wrong three ways: it is unsigned
# (no Content Credentials, no AIGC label), it lands in the engine's own
# outputs folder where the artist never looks, and on a PC without FFmpeg the
# whole render fails after the frames are done (FileNotFoundError).
#
# The frames come back to the app as pictures either way (output_images), so
# for requests with p.do_not_save_samples (the API's save_images=False) the
# copy is skipped. Forge's own UI renders still get their MP4.
#
# 2. The first half is let go before the second loads.
# Wan 2.2 is two models, switched mid-render through the engine's Refiner
# (modules/sd_samplers_common.py apply_refiner → sd_models.forge_model_reload).
# The reload drops its own reference to the first model, but the sampler that
# is still running keeps two more: its schedule linker (sampler.model_wrap,
# whose inner_model is the whole engine object: diffusion model, text encoder,
# VAE) and the patcher held by sample_img2img for its clean-up. So the first
# set stays in memory while the second is read from disk: the engine went
# from 33 GB to 52–58 GB at the switch and a 32 GB PC ran out (measured
# 2026-11-23). Before a Refiner reload this takes those references away, the
# way the objects' own clean-up would (weights off the card, unpinned,
# detached), so the reload's own gc frees the first set.
#
# 3. Part of the card stays free while a video model is loaded.
# With the engine's "GPU Weights" at its default (all of the card), a clip's
# weights fill what is free and the frames' working memory spills into shared
# memory once other programs hold a few GB: one step ran 9 minutes instead of
# 15 s and Stop could not end it (2026-11-22). With a fifth kept back the
# steps ran evenly with 3.9 GB of the card in use elsewhere (2026-11-24).
# That fifth is enough for one pass a step (Fast: CFG 1). Full quality (CFG
# above 1) runs two passes a step, and with a fifth its steps went 67, 82,
# 169, 243 s and rising; with two fifths kept back they ran at an even 42 s
# (2026-11-24, 3 s at 480p, 3.2 GB of the card in use elsewhere).
# Held in memory only (never written to the engine's settings) and given back
# as soon as a picture model loads.

import gc
import weakref

from modules import images, scripts, sd_models

_MARK = "_infinisx_video"
# The share of the card a video model's weights may take (the engine's "GPU Weights"):
# one pass a step (CFG 1), and two passes a step (CFG above 1).
VIDEO_GPU_SHARE = 0.8
VIDEO_GPU_SHARE_TWO_PASSES = 0.6
_share_applied = None
# The render that is starting runs two passes a step (set before its model loads).
_two_passes = False


def skip_unsaved(original):
    def save_video(p, frames, *args, **kwargs):
        if not isinstance(p, str) and getattr(p, "do_not_save_samples", False):
            return None
        return original(p, frames, *args, **kwargs)

    setattr(save_video, _MARK, True)
    return save_video


def let_go(engine, model, objects, patcher_type):
    """Among `objects`: every patcher of `model` unpins, detaches and drops it;
    every schedule linker pointing at `engine` drops it. Returns how many did."""
    count = 0
    for o in objects:
        try:
            if isinstance(o, patcher_type):
                if getattr(o, "model", None) is model:
                    o.unpin_all_weights()
                    o.detach(unpatch_all=False)
                    o.model = None
                    count += 1
            elif type(o).__name__ == "ForgeScheduleLinker" and getattr(o, "inner_model", None) is engine:
                o.inner_model = None
                count += 1
        except Exception as e:  # one odd object never stops the sweep
            print(f"InfinisX video: could not release {type(o).__name__} ({e})", flush=True)
    return count


def _holders(obj):
    """Type names of what still refers to obj (frames left out: they are this check itself)."""
    names = [type(r).__name__ for r in gc.get_referrers(obj) if type(r).__name__ != "frame"]
    return ", ".join(sorted(set(names))[:8]) or "nothing listed"


def _release_first_model():
    """Before a Refiner reload: (weak refs to the old diffusion model and engine object) or None when there is nothing to do."""
    from backend.args import dynamic_args

    if not getattr(dynamic_args, "loading_refiner", False):
        return None
    data = sd_models.model_data
    # Same hash: forge_model_reload returns the loaded model untouched, so must we.
    if data.forge_hash == str(data.forge_loading_parameters):
        return None
    engine = data.sd_model
    objects = getattr(engine, "forge_objects", None)
    if objects is None or getattr(objects, "unet", None) is None:
        return None

    from backend import memory_management
    from backend.patcher.base import ModelPatcher

    model = objects.unet.model
    if model is None:
        return None
    # Off the card first, while the patchers are still whole (the reload's own unload then finds nothing).
    memory_management.unload_all_models()
    let_go(engine, model, gc.get_objects(), ModelPatcher)
    return weakref.ref(model), weakref.ref(engine)


def gpu_share(asked, video, two_passes=False):
    """The share of the card for weights: the engine's own setting, capped while a video model is loaded."""
    if not video:
        return asked
    return min(asked, VIDEO_GPU_SHARE_TWO_PASSES if two_passes else VIDEO_GPU_SHARE)


def _reserve_for_video():
    """After a model load: apply gpu_share when it changed."""
    global _share_applied
    from backend import memory_management
    from backend.args import dynamic_args
    from modules.shared import opts

    asked = float(getattr(opts, "setting_allocated_vram", 1.0))
    share = gpu_share(asked, bool(getattr(dynamic_args, "wan", False)), _two_passes)
    if _share_applied is None and share == asked:
        return  # nothing of ours to undo
    if share != _share_applied:
        memory_management.set_reserved_memory(share)
        _share_applied = share
        if share != asked:
            print(f"InfinisX video: {round((1 - share) * 100)}% of the graphics card kept free while the video model is loaded.", flush=True)


def release_before_refiner(original):
    def forge_model_reload(*args, **kwargs):
        watch = None
        try:
            watch = _release_first_model()
        except Exception as e:  # housekeeping never stops a render
            print(f"InfinisX video: could not release the first model before the switch ({e})", flush=True)
        try:
            result = original(*args, **kwargs)
            try:
                _reserve_for_video()
            except Exception as e:
                print(f"InfinisX video: could not set the graphics card share ({e})", flush=True)
            return result
        finally:
            if watch is not None:
                try:
                    kept = [(name, ref()) for name, ref in zip(("diffusion model", "engine object"), watch)]
                    kept = [(name, obj) for name, obj in kept if obj is not None]
                    if kept:
                        print("InfinisX video: the first model is still in memory after the switch: " + "; ".join(f"{name} held by {_holders(obj)}" for name, obj in kept), flush=True)
                    else:
                        print("InfinisX video: the first model was released before the second loaded.", flush=True)
                    del kept
                except Exception:
                    pass

    setattr(forge_model_reload, _MARK, True)
    return forge_model_reload


class InfinisxVideoMemory(scripts.Script):
    """Notes, before a render's model loads, whether it runs two passes a step."""

    def title(self):
        return "InfinisX video memory"

    def show(self, is_img2img):
        return scripts.AlwaysVisible

    def before_process(self, p, *args):
        global _two_passes
        try:
            _two_passes = float(getattr(p, "cfg_scale", 1.0)) > 1.0
        except Exception:
            _two_passes = False


if not getattr(images.save_video, _MARK, False):
    images.save_video = skip_unsaved(images.save_video)

if not getattr(sd_models.forge_model_reload, _MARK, False):
    sd_models.forge_model_reload = release_before_refiner(sd_models.forge_model_reload)
