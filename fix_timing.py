import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
with open(path, "r", encoding="utf-8") as f:
    html = f.read()

# 1. Fix root duration to match actual content end (27.11s) instead of 32.31
html = html.replace('data-duration="32.31"', 'data-duration="27.110"')

# 2. Fix BGM duration
html = html.replace('src="assets/music/background_music.mp3" data-start="0" data-duration="27.110"', 'src="assets/music/background_music.mp3" data-start="0" data-duration="27.110"')

with open(path, "w", encoding="utf-8") as f:
    f.write(html)

print("Fixed root duration: 32.31 -> 27.110")
