import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
with open(path, "r", encoding="utf-8") as f:
    html = f.read()

# FIX 1: scene-00 hook - text is centered over the full image, looks wrong
# The hook scene background image fills the full screen, but the s0-layout uses
# align-items:center which centers text in the middle of the image.
# Move the text to the bottom-left so it doesn't cover the illustration center.
html = html.replace(
    '.s0-layout { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center; padding: 0 200px; }',
    '.s0-layout { display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end; height: 100%; text-align: left; padding: 0 0 120px 76px; }')

# FIX 2: scene-content is 58% wide - but scenes use 58%/42% split
# The content is on the left 58%, image on right 58% starting at 42%
# This means content is full screen but image overlaps it - that's correct
# The "only half screen" issue: the image is 58% wide starting at 42%, 
# so it shows in the right portion. But .scene-content has width:58% with 
# opacity:0 initially - when the scene shows, the content area (left 58%) 
# and the image (right 58% from 42%) overlap in the middle 42% area.
# The image uses object-fit:cover which crops to fill 58% of the screen width.
# This is actually a half-screen image, which is by design but the user wants full screen.

# Actually re-reading: "后续所有的图为什么只有半幅画面" - the images only show in half the frame
# The hero-img is 58% wide starting at 42% - that's the right 58%, which is half the screen
# Change to full-screen background images for a better visual impact

# Make hero images full-screen background instead of half
for n in [2, 3, 4, 5]:
    old_img = f'#scene-0{n} .hero-img {{ position: absolute; left: 42%; top: 0; width: 58%; height: 100%; object-fit: cover; object-position: center; opacity: 0; }}'
    new_img = f'#scene-0{n} .hero-img {{ position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center; opacity: 0; }}'
    html = html.replace(old_img, new_img)
    
    old_shade = f'#scene-0{n} .hero-shade {{ position: absolute; left: 42%; top: 0; width: 58%; height: 100%; background: linear-gradient(90deg, #0b0f12 0%, rgba(11,15,18,.30) 20%, transparent 50%); pointer-events: none; opacity: 0; }}'
    new_shade = f'#scene-0{n} .hero-shade {{ position: absolute; inset: 0; width: 100%; height: 100%; background: linear-gradient(90deg, #0b0f12 0%, rgba(11,15,18,.65) 35%, rgba(11,15,18,.35) 65%, rgba(11,15,18,.15) 100%); pointer-events: none; opacity: 0; }}'
    html = html.replace(old_shade, new_shade)

# Make scene-content narrower so text doesn't overlap image center
html = html.replace(
    '.scene-content { width: 58%; height: 100%; padding: 64px 54px 150px 76px; opacity: 0; position: relative; z-index: 5; }',
    '.scene-content { width: 62%; height: 100%; padding: 64px 64px 150px 76px; opacity: 0; position: relative; z-index: 5; }')

with open(path, "w", encoding="utf-8") as f:
    f.write(html)

print("Applied fixes:")
print("1. Hook scene text moved to bottom-left instead of centered")
print("2. All hero images changed from 58% half-screen to full-screen background")
print("3. Shade gradients adjusted for full-screen layout")
print("4. Scene content width adjusted")
