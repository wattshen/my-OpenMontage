import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# Center the hook text vertically, keep left-aligned with good padding
old = '.s0-layout { display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end; height: 100%; text-align: left; padding: 0 0 120px 76px; }'
new = '.s0-layout { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center; padding: 0 100px; }'
html = html.replace(old, new)

open(path, "w", encoding="utf-8").write(html)
print("Hook text now centered")
