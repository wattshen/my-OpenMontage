import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# Remove CSS rules for hero-shade (4 lines)
for n in [2, 3, 4, 5]:
    pattern = re.compile(rf'#scene-0{n} \.hero-shade \{{[^}}]+\}}')
    html = pattern.sub('', html)

# Remove the divs
for n in [2, 3, 4, 5]:
    old = f'<div data-hf-id="hf-s{n}-shade" id="s{n}-shade" class="hero-shade"></div>'
    html = html.replace(old, '')

# Remove GSAP lines that animate the shades
html = html.replace('tl.to("#s2-shade", { opacity: 1, duration: 0.7 }, 0);\n', '')
html = html.replace('tl.to("#s3-shade", { opacity: 1, duration: 0.7 }, 0);\n', '')
html = html.replace('tl.to("#s4-shade", { opacity: 1, duration: 0.7 }, 0);\n', '')
html = html.replace('tl.to("#s5-shade", { opacity: 1, duration: 0.7 }, 0);\n', '')

open(path, "w", encoding="utf-8").write(html)
print("Removed all hero-shade elements")
