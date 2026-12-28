"""Export one image from an embedded CVEX point lattice (Houdini 22)."""
import argparse
import math
import struct
import zlib
from pathlib import Path
import hou

def png_chunk(tag, data):
    return (struct.pack(">I", len(data)) + tag + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff))

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("hip", type=Path)
    p.add_argument("output_png", type=Path)
    p.add_argument("--frame", type=int, default=1, choices=range(1, 73))
    p.add_argument("--preview", action="store_true", help="Use 320 x 200 without saving changes to the HIP")
    args = p.parse_args()
    if args.output_png.suffix.lower() != ".png":
        p.error("Output must be a PNG path")
    if args.output_png.exists():
        p.error("Output exists; choose a new filename")
    hou.hipFile.load(str(args.hip.resolve()), suppress_save_prompt=True, ignore_load_warnings=False)
    ray = hou.node("/obj/SHADER_CITY/RAYMARCH_FRACTAL")
    if ray is None:
        raise RuntimeError("Expected embedded raymarch node not found")
    obj = ray.parent()
    hou.setFrame(args.frame)
    if args.preview:
        obj.parm("width").set(320)
        obj.parm("height").set(200)
    w, h = obj.parm("width").evalAsInt(), obj.parm("height").evalAsInt()
    ray.cook(force=True)
    if ray.errors():
        raise RuntimeError(str(ray.errors()))
    c = ray.geometry().pointFloatAttribValues("Cd")
    if len(c) != w*h*3 or not all(map(math.isfinite, c)):
        raise RuntimeError("Invalid Cd sample count or non-finite value")
    rgb = bytes(round(max(0., min(1., x))*255) for x in c)
    raw = b"".join(b"\0" + rgb[y*w*3:(y+1)*w*3] for y in range(h))
    image = (b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", struct.pack(">IIBBBBB", w,h,8,2,0,0,0))
             + png_chunk(b"IDAT", zlib.compress(raw,3)) + png_chunk(b"IEND", b""))
    with args.output_png.open("xb") as f:
        f.write(image)
    print(f"Wrote {args.output_png} ({w} x {h}), frame {args.frame}. HIP unchanged.")

if __name__ == "__main__":
    main()
