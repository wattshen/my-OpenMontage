import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# 1. Remove the hook-sub div
html = html.replace('<div data-hf-id="hf-imcl" id="hook-sub" class="hook-sub">本地模型太差替代不了云模型，云模型太贵不如一次性本地</div>\n', '')

# 2. Remove hook-sub from GSAP (already simplified, but check)
html = html.replace('  tl.to("#hook-sub", { opacity: 0, duration: 0.4 }, 4.5);\n', '')

# 3. Bump title even bigger and more prominent
html = html.replace(
    ".hook-title { font-size: 96px; font-weight: 900; color: #ffffff; letter-spacing: .02em; text-shadow: 0 4px 20px rgba(0,0,0,1), 0 0 60px rgba(0,0,0,.6); opacity: 1; }",
    ".hook-title { font-size: 120px; font-weight: 900; color: #ffffff; letter-spacing: .03em; text-shadow: 0 6px 30px rgba(0,0,0,1), 0 0 80px rgba(0,0,0,.5), 0 2px 4px rgba(0,0,0,.9); opacity: 1; }")

open(path, "w", encoding="utf-8").write(html)
print("Done: sub removed, title bumped to 120px")
