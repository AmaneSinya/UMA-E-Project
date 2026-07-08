import os
import sys
import time
import UnityPy

BASE = r"C:/kakaogames/umamusume/client/Assets/dat"
OUT = r"C:/AI/Claude_Uma/tools/bundle_paths_full.txt"

t0 = time.time()
n_files = 0
n_unity = 0
dirs = sorted(os.listdir(BASE))
total_dirs = len(dirs)
with open(OUT, "w", encoding="utf-8") as out:
    for i, d in enumerate(dirs):
        dp = os.path.join(BASE, d)
        if not os.path.isdir(dp):
            continue
        for fn in os.listdir(dp):
            p = os.path.join(dp, fn)
            n_files += 1
            try:
                env = UnityPy.load(p)
            except Exception:
                continue
            if env.container:
                n_unity += 1
                for k in env.container.keys():
                    out.write(f"{fn}\t{k}\n")
        if i % 32 == 0:
            elapsed = time.time() - t0
            print(f"[{i}/{total_dirs}] dirs, {n_files} files, {n_unity} unity, {elapsed:.0f}s elapsed", flush=True)
            out.flush()

elapsed = time.time() - t0
print(f"DONE: scanned {n_files} files ({n_unity} unity bundles) in {elapsed:.1f}s")
