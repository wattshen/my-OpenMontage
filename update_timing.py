import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

total = 23.750

replacements = [
    ('data-start="0" data-duration="8.694"',      'data-start="0" data-duration="5.334"'),
    ('data-start="8.694" data-duration="2.415"',   'data-start="5.334" data-duration="2.415"'),
    ('data-start="11.109" data-duration="2.601"',  'data-start="7.749" data-duration="2.601"'),
    ('data-start="13.710" data-duration="5.155"',  'data-start="10.350" data-duration="5.155"'),
    ('data-start="18.865" data-duration="4.414"',  'data-start="15.505" data-duration="4.414"'),
    ('data-start="23.279" data-duration="3.831"',  'data-start="19.919" data-duration="3.831"'),
    ('data-duration="27.110"',                     f'data-duration="{total}"'),
]

for old, new in replacements:
    cnt = html.count(old)
    html = html.replace(old, new)
    print(f'  {old!r} -> {new!r}  ({cnt} replacements)')

# Also update GSAP hook fade-out (was at 7.8, scene now 5.334s)
# hook-title/sub fade out should be ~4.8s
html = html.replace(
    'tl.to("#hook-title", { opacity: 0, duration: 0.3 }, 7.8);',
    'tl.to("#hook-title", { opacity: 0, duration: 0.3 }, 4.8);')
html = html.replace(
    'tl.to("#hook-sub", { opacity: 0, duration: 0.3 }, 7.8);',
    'tl.to("#hook-sub", { opacity: 0, duration: 0.3 }, 4.8);')

open(path, "w", encoding="utf-8").write(html)
print("Done")
