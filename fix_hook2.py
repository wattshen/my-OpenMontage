import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# Remove the ugly overlay
html = html.replace('<div id="hook-overlay" class="hook-overlay"></div>', '')
html = html.replace(".hook-overlay { position: absolute; inset: 0; background: radial-gradient(ellipse 70% 55% at 50% 48%, rgba(6,8,10,.82) 0%, rgba(6,8,10,.55) 60%, transparent 100%); pointer-events: none; z-index: 1; }\n", "")

# Title/sub should be visible from the start (opacity:1), no fade-in
# Update CSS: opacity from 0 to 1
html = html.replace(
    ".hook-title { font-size: 72px; font-weight: 800; color: #ffffff; text-shadow: 0 2px 12px rgba(0,0,0,.8), 0 0 40px rgba(0,0,0,.5); opacity: 0; }",
    ".hook-title { font-size: 72px; font-weight: 800; color: #ffffff; text-shadow: 0 2px 12px rgba(0,0,0,.9), 0 1px 3px rgba(0,0,0,.6); opacity: 1; }")
html = html.replace(
    ".hook-sub { font-size: 34px; color: rgba(244,241,234,.92); text-shadow: 0 2px 8px rgba(0,0,0,.8); margin-top: 28px; opacity: 0; }",
    ".hook-sub { font-size: 34px; color: rgba(244,241,234,.92); text-shadow: 0 2px 8px rgba(0,0,0,.9); margin-top: 28px; opacity: 1; }")

# Remove GSAP fade-in lines for hook-title/sub, replace with just fade-out at end
old_gsap = '''  // Hook scene
  tl.to("#hook-title", { opacity: 1, duration: 0.8 }, 0.5);
  tl.to("#hook-sub", { opacity: 1, duration: 0.8 }, 1.5);
  tl.to("#hook-title", { opacity: 0, duration: 0.3 }, 4.8);
  tl.to("#hook-sub", { opacity: 0, duration: 0.3 }, 4.8);'''
new_gsap = '''  // Hook scene - title/sub visible from start, fade out near end
  tl.to("#hook-title", { opacity: 0, duration: 0.4 }, 4.5);
  tl.to("#hook-sub", { opacity: 0, duration: 0.4 }, 4.5);'''
html = html.replace(old_gsap, new_gsap)

open(path, "w", encoding="utf-8").write(html)
print("Done: overlay removed, title/sub visible from t=0, fade out at 4.5s")
