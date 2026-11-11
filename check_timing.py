import wave, os, re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
with open(path, "r", encoding="utf-8") as f:
    html = f.read()

# Check root duration
root_dur = re.search(r'data-duration="([0-9.]+)"\s+data-width', html).group(1)
print(f"Root data-duration: {root_dur}s")

# Last scene ends at 27.110s but root says 32.31
# Check what happens after 27.110 - is there content?
scenes = re.findall(r'data-start="([0-9.]+)"\s+data-duration="([0-9.]+)"\s+data-track-index="1"', html)
for s, d in scenes:
    print(f"  scene start={s} dur={d} end={float(s)+float(d):.3f}")

# The last scene ends at 27.110s
# Root is 32.31s - there's a 5.2s gap with no content
print(f"\nGap after last scene: {float(root_dur) - 27.110:.3f}s")

# Check caption timings - are they aligned to audio?
captions = re.findall(r'data-start="([0-9.]+)"\s+data-duration="([0-9.]+)"\s+data-track-index="5"', html)
for s, d in captions:
    print(f"  caption start={s} dur={d} end={float(s)+float(d):.3f}")
