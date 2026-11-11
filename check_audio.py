import wave, os

d = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\assets\audio"
declared = {'s0': 8.694, 's1': 2.415, 's2': 2.601, 's3': 5.155, 's4': 4.414, 's5': 3.831}
for k in ['s0','s1','s2','s3','s4','s5']:
    p = os.path.join(d, f'{k}.wav')
    with wave.open(p, 'r') as w:
        actual = w.getnframes() / w.getframerate()
        exp = declared[k]
        print(f"{k}: actual={actual:.3f}s  declared={exp}s  diff={actual-exp:+.3f}s")
