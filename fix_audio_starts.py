import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# Fix audio start times to match new scene times
# nar-s1: 8.694 -> 5.334
html = html.replace('id="nar-s1" src="assets/audio/s1.wav" data-start="8.694"',
                    'id="nar-s1" src="assets/audio/s1.wav" data-start="5.334"')
# nar-s2: 11.109 -> 7.749
html = html.replace('id="nar-s2" src="assets/audio/s2.wav" data-start="11.109"',
                    'id="nar-s2" src="assets/audio/s2.wav" data-start="7.749"')
# nar-s3: 13.710 -> 10.350
html = html.replace('id="nar-s3" src="assets/audio/s3.wav" data-start="13.710"',
                    'id="nar-s3" src="assets/audio/s3.wav" data-start="10.350"')
# nar-s4: 18.865 -> 15.505
html = html.replace('id="nar-s4" src="assets/audio/s4.wav" data-start="18.865"',
                    'id="nar-s4" src="assets/audio/s4.wav" data-start="15.505"')
# nar-s5: 23.279 -> 19.919
html = html.replace('id="nar-s5" src="assets/audio/s5.wav" data-start="23.279"',
                    'id="nar-s5" src="assets/audio/s5.wav" data-start="19.919"')

open(path, "w", encoding="utf-8").write(html)

# Verify
html = open(path, encoding="utf-8").read()
for m in re.finditer(r'id="nar-s(\d)" src="assets/audio/s\1\.wav" data-start="([0-9.]+)"', html):
    print(f"nar-s{m.group(1)}: start={m.group(2)}s")
