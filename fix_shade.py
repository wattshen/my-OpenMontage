import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
with open(path, "r", encoding="utf-8") as f:
    html = f.read()

# Add ids to shade divs
for n in [2,3,4,5]:
    old = f'<div data-hf-id="hf-s{n}-shade" class="hero-shade"></div>'
    new = f'<div data-hf-id="hf-s{n}-shade" id="s{n}-shade" class="hero-shade"></div>'
    html = html.replace(old, new)

with open(path, "w", encoding="utf-8") as f:
    f.write(html)

# Verify
all_ids = set(re.findall(r'id="([^"]+)"', html))
gsap_refs = set(re.findall(r'tl\.to\("#([^"]+)"', html))
missing = gsap_refs - all_ids
print(f"GSAP refs not found: {missing if missing else 'none'}")
