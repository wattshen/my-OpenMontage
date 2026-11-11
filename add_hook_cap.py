import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# 1. Update hook title/sub to be the title (larger, centered)
# 2. Add a caption for the hook scene (bottom, same style as other captions)

# Add hook caption
hook_caption = '''  <div data-hf-id="hf-cap-s0" id="cap-s0" class="clip caption" data-start="0" data-duration="5.334" data-track-index="5">到底要不要搞本地部署？本地模型太差替代不了云模型，云模型太贵不如一次性本地</div>
'''

# Insert before cap-s1
html = html.replace(
    '  <div data-hf-id="hf-cap-s1" id="cap-s1" class="clip caption"',
    hook_caption + '  <div data-hf-id="hf-cap-s1" id="cap-s1" class="clip caption"'
)

open(path, "w", encoding="utf-8").write(html)
print("Hook caption added")
