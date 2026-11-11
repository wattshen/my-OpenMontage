import os, wave

d = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\assets\audio"

# Remove test files
for f in ['s0_test.wav', 's0_tmp.wav', 's0_s2.wav', 's0_test_0.3.wav', 's0_test_0.25.wav', 's0_test_0.2.wav']:
    p = os.path.join(d, f)
    if os.path.exists(p):
        os.remove(p)
        print(f'Removed {f}')

# Final verification
print('\n=== Final Audio State ===')
declared = {'s0':5.334,'s1':2.415,'s2':2.601,'s3':5.155,'s4':4.414,'s5':3.831}
for k in ['s0','s1','s2','s3','s4','s5']:
    p = os.path.join(d, f'{k}.wav')
    with wave.open(p, 'r') as w:
        actual = w.getnframes() / w.getframerate()
        exp = declared[k]
        status = 'OK' if abs(actual - exp) < 0.01 else f'MISMATCH diff={actual-exp:+.3f}'
        print(f'  {k}.wav: actual={actual:.3f}s  declared={exp}s  {status}')

# Verify HTML
html = open(r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html", encoding="utf-8").read()
import re
scenes = re.findall(r'data-start="([0-9.]+)" data-duration="([0-9.]+)" data-track-index="1"', html)
print('\n=== Scene Timing ===')
prev_end = 0
for s, d in scenes:
    start, dur = float(s), float(d)
    gap = start - prev_end
    gap_str = 'OK' if abs(gap) < 0.001 else f'GAP={gap:+.3f}s'
    print(f'  start={start:.3f}  dur={dur:.3f}  end={start+dur:.3f}  {gap_str}')
    prev_end = start + dur
print(f'Total content ends at: {prev_end:.3f}s')
