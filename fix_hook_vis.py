import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# Add a dark overlay behind the hook text area so title/sub are readable
# The hook scene background is an illustration - need a semi-transparent dark panel
# behind the text

# Add a dark overlay to scene-00 that covers the center area
old_section_start = '<section data-hf-id="hf-hook" id="scene-00" class="scene clip" data-start="0" data-duration="5.334" data-track-index="1" style="background: url(\'assets/images/scene-00-hook.png\') center/cover no-repeat;">'
new_section_start = '''<section data-hf-id="hf-hook" id="scene-00" class="scene clip" data-start="0" data-duration="5.334" data-track-index="1" style="background: url('assets/images/scene-00-hook.png') center/cover no-repeat;">
    <div id="hook-overlay" class="hook-overlay"></div>'''
html = html.replace(old_section_start, new_section_start)

# Add CSS for the overlay - a centered dark panel
old_s0css = '.s0-layout { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center; padding: 0 100px; }'
new_s0css = '''.hook-overlay { position: absolute; inset: 0; background: radial-gradient(ellipse 70% 55% at 50% 48%, rgba(6,8,10,.82) 0%, rgba(6,8,10,.55) 60%, transparent 100%); pointer-events: none; z-index: 1; }
    .s0-layout { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center; padding: 0 100px; position: relative; z-index: 2; }'''
html = html.replace(old_s0css, new_s0css)

# Make title/sub more readable
old_title = '.hook-title { font-size: 64px; font-weight: 700; color: #f4f1ea; opacity: 0; }'
new_title = '.hook-title { font-size: 72px; font-weight: 800; color: #ffffff; text-shadow: 0 2px 12px rgba(0,0,0,.8), 0 0 40px rgba(0,0,0,.5); opacity: 0; }'
html = html.replace(old_title, new_title)

old_sub = '.hook-sub { font-size: 36px; color: #9aa2a8; margin-top: 32px; opacity: 0; }'
new_sub = '.hook-sub { font-size: 34px; color: rgba(244,241,234,.92); text-shadow: 0 2px 8px rgba(0,0,0,.8); margin-top: 28px; opacity: 0; }'
html = html.replace(old_sub, new_sub)

open(path, "w", encoding="utf-8").write(html)
print("Hook overlay + text shadow added")
