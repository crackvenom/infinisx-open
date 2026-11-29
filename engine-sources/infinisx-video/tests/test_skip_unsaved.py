# Run: python -I tests/test_skip_unsaved.py  (from engine-ext/infinisx-video)
# Stands in fake `modules.images` / `modules.sd_models` so the script can be loaded without the engine.
import os
import sys
import types
import importlib.util

calls = []


def fake_save_video(p, frames, *args, **kwargs):
    calls.append((p, len(frames)))
    return "engine-copy.mp4"


modules = types.ModuleType("modules")
images = types.ModuleType("modules.images")
images.save_video = fake_save_video
modules.images = images
sd_models = types.ModuleType("modules.sd_models")
sd_models.forge_model_reload = lambda: None
modules.sd_models = sd_models
engine_scripts = types.ModuleType("modules.scripts")
engine_scripts.Script = type("Script", (), {})
engine_scripts.AlwaysVisible = object()
modules.scripts = engine_scripts
sys.modules["modules.scripts"] = engine_scripts
sys.modules["modules"] = modules
sys.modules["modules.images"] = images
sys.modules["modules.sd_models"] = sd_models

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("infinisx_video", os.path.join(here, "..", "scripts", "infinisx_video.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class P:
    def __init__(self, unsaved):
        self.do_not_save_samples = unsaved


assert images.save_video(P(True), [1, 2, 3]) is None, "API render: no engine copy"
assert calls == [], calls
assert images.save_video(P(False), [1, 2]) == "engine-copy.mp4", "UI render: the engine's MP4 as before"
assert images.save_video("basename", [1]) == "engine-copy.mp4", "a plain name (extras tab): as before"
assert len(calls) == 2, calls

# Loading twice (a scripts reload) wraps once.
spec.loader.exec_module(mod)
calls.clear()
images.save_video(P(False), [1])
assert len(calls) == 1, calls
print("ok")
