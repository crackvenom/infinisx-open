# Run: python -I tests/test_release_first_model.py  (from engine-ext/infinisx-video)
# The Refiner reload lets go of the first Wan model first. Fakes stand in for the engine.
import gc
import importlib.util
import os
import sys
import types

log = []


class ModelPatcher:
    def __init__(self, model, pinned):
        self.model = model
        self.pinned = pinned

    def unpin_all_weights(self):
        assert self.model is not None, "unpinned while the model is still there"
        log.append("unpin")
        self.pinned.clear()

    def detach(self, unpatch_all=True):
        assert self.model is not None and unpatch_all is False
        log.append("detach")


class ForgeScheduleLinker:
    def __init__(self, engine):
        self.inner_model = engine


class Model:
    pass


class Objects:
    def __init__(self, unet):
        self.unet = unet


class Engine:
    def __init__(self, unet):
        self.forge_objects = Objects(unet)


class Data:
    forge_hash = "high"
    forge_loading_parameters = "low"
    sd_model = None


class dynamic_args:
    loading_refiner = False
    wan = False


class opts:
    setting_allocated_vram = 1.0


shares = []


def mod(name, **attrs):
    m = types.ModuleType(name)
    for k, v in attrs.items():
        setattr(m, k, v)
    sys.modules[name] = m
    return m


def unload_all_models():
    log.append("unload")


def original_reload():
    # The engine's own reload: its reference goes, then gc, then the new model.
    log.append("reload")
    Data.sd_model = None
    gc.collect()
    Data.sd_model = Engine(ModelPatcher(Model(), set()))
    Data.forge_hash = str(Data.forge_loading_parameters)
    return Data.sd_model, True


class Script:
    pass


images = mod("modules.images", save_video=lambda p, frames, *a, **k: None)
sd_models = mod("modules.sd_models", model_data=Data, forge_model_reload=original_reload)
engine_scripts = mod("modules.scripts", Script=Script, AlwaysVisible=object())
mod("modules", images=images, sd_models=sd_models, scripts=engine_scripts)
mod("backend")
mod("backend.args", dynamic_args=dynamic_args)
mod("backend.memory_management", unload_all_models=unload_all_models, set_reserved_memory=shares.append)
mod("modules.shared", opts=opts)
mod("backend.patcher")
mod("backend.patcher.base", ModelPatcher=ModelPatcher)
sys.modules["backend"].memory_management = sys.modules["backend.memory_management"]

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("infinisx_video", os.path.join(here, "..", "scripts", "infinisx_video.py"))
video = importlib.util.module_from_spec(spec)
spec.loader.exec_module(video)

# --- let_go: only the old model's patchers and the old engine's linkers ------
old_model, other_model = Model(), Model()
pinned = {"a", "b"}
mine, clone, other = ModelPatcher(old_model, pinned), ModelPatcher(old_model, pinned), ModelPatcher(other_model, {"x"})
old_engine, other_engine = Engine(mine), Engine(other)
link, other_link = ForgeScheduleLinker(old_engine), ForgeScheduleLinker(other_engine)
n = video.let_go(old_engine, old_model, [mine, clone, other, link, other_link, 5, "text", None], ModelPatcher)
assert n == 3, n
assert mine.model is None and clone.model is None and other.model is other_model
assert link.inner_model is None and other_link.inner_model is other_engine
assert pinned == set() and other.pinned == {"x"}
assert log == ["unpin", "detach", "unpin", "detach"], log

# --- an ordinary reload (no Refiner): the engine's own, nothing touched ------
log.clear()
running = ModelPatcher(Model(), {"k"})  # what sample_img2img keeps for its clean-up
Data.sd_model = Engine(running)
Data.forge_hash, Data.forge_loading_parameters = "high", "low"
kept_model = running.model
sd_models.forge_model_reload()
assert log == ["reload"], log
assert running.model is kept_model

# --- a Refiner reload: the first model is free before the second loads -------
log.clear()
running = ModelPatcher(Model(), {"k"})
Data.sd_model = Engine(running)
sampler_link = ForgeScheduleLinker(Data.sd_model)  # sampler.model_wrap
Data.forge_hash, Data.forge_loading_parameters = "high", "low"
dynamic_args.loading_refiner = True
freed = []
import weakref

weakref.finalize(running.model, lambda: freed.append(list(log)))
sd_models.forge_model_reload()
assert log[:3] == ["unload", "unpin", "detach"] and log[-1] == "reload", log
assert running.model is None and sampler_link.inner_model is None
assert freed, "the first model outlived the switch"

# --- same hash: the engine keeps the loaded model, so nothing is taken away --
log.clear()
running = ModelPatcher(Model(), set())
Data.sd_model = Engine(running)
Data.forge_hash = Data.forge_loading_parameters = "same"
kept_model = running.model
video._release_first_model()
assert log == [] and running.model is kept_model

# --- the card's share: a fifth kept free only while a video model is loaded ---
assert video.gpu_share(1.0, True) == 0.8 and video.gpu_share(1.0, False) == 1.0
assert video.gpu_share(0.6, True) == 0.6, "a lower setting of the engine's own is kept"
assert shares == [], shares  # picture models only so far: the engine's setting was never touched
dynamic_args.loading_refiner = False
dynamic_args.wan = True
Data.forge_hash, Data.forge_loading_parameters = "picture", "video-high"
sd_models.forge_model_reload()
assert shares == [0.8], shares
Data.forge_hash, Data.forge_loading_parameters = "video-high", "video-low"
sd_models.forge_model_reload()
assert shares == [0.8], "set once, not at every load"
dynamic_args.wan = False
Data.forge_hash, Data.forge_loading_parameters = "video-low", "picture"
sd_models.forge_model_reload()
assert shares == [0.8, 1.0], shares  # given back when a picture model loads

# --- two passes a step (CFG above 1): two fifths kept free --------------------
assert video.gpu_share(1.0, True, True) == 0.6 and video.gpu_share(1.0, False, True) == 1.0
assert video.gpu_share(0.5, True, True) == 0.5, "a lower setting of the engine's own is kept"


class P:
    def __init__(self, cfg_scale):
        self.cfg_scale = cfg_scale


hook = video.InfinisxVideoMemory()
assert hook.show(True) is engine_scripts.AlwaysVisible and hook.title()
hook.before_process(P(3.5))  # Full quality: noted before the model loads
dynamic_args.wan = True
Data.forge_hash, Data.forge_loading_parameters = "picture", "video-high"
sd_models.forge_model_reload()
assert shares == [0.8, 1.0, 0.6], shares
Data.forge_hash, Data.forge_loading_parameters = "video-high", "video-low"
sd_models.forge_model_reload()
assert shares == [0.8, 1.0, 0.6], "the second half keeps the same share"
hook.before_process(P(1))  # then a Fast clip
Data.forge_hash, Data.forge_loading_parameters = "video-low", "video-high"
sd_models.forge_model_reload()
assert shares == [0.8, 1.0, 0.6, 0.8], shares
hook.before_process(P(7))  # a picture render with CFG: the engine's own setting
dynamic_args.wan = False
Data.forge_hash, Data.forge_loading_parameters = "video-high", "picture"
sd_models.forge_model_reload()
assert shares == [0.8, 1.0, 0.6, 0.8, 1.0], shares
hook.before_process(object())  # no cfg_scale on it: one pass
assert video._two_passes is False

# Loading twice (a scripts reload) wraps once.
first = sd_models.forge_model_reload
spec.loader.exec_module(video)
assert sd_models.forge_model_reload is first
print("ok")
