import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# Add a background image to scene-01 using the hook image (dimmed)
old = '<section data-hf-id="hf-0w0z" id="scene-01" class="scene clip" data-start="5.334" data-duration="2.415" data-track-index="1">'
new = '<section data-hf-id="hf-0w0z" id="scene-01" class="scene clip" data-start="5.334" data-duration="2.415" data-track-index="1" style="background: url(\'assets/images/scene-00-hook.png\') center/cover no-repeat;">'
html = html.replace(old, new)

open(path, "w", encoding="utf-8").write(html)
print("Added hook image background to scene-01")
