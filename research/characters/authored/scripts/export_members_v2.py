"""Export the shared bind pose and the artist's material slots, one wardrobe per GLB."""
import sys
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from people_v2 import KEYS, character

if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    dest = Path(args[0])
    dest.mkdir(parents=True, exist_ok=True)
    for key in args[1:] or KEYS:
        for suit in (False, True):
            bpy.ops.wm.read_factory_settings(use_empty=True)
            rig, mesh = character(key, suit)
            name = key + ("-suit" if suit else "")
            bpy.ops.export_scene.gltf(
                filepath=str(dest / (name + ".glb")), export_format="GLB",
                export_animations=False, export_yup=True, export_materials="EXPORT",
                export_def_bones=False, export_vertex_color="MATERIAL",
                export_all_vertex_colors=False, export_cameras=False, export_lights=False,
            )
