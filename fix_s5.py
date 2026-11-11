import wave, os

d = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\assets\audio"
src = os.path.join(d, "s5_new.wav")
dst = os.path.join(d, "s5.wav")
target = 3.831

with wave.open(src, "r") as w:
    rate = w.getframerate()
    nchan = w.getnchannels()
    sw = w.getsampwidth()
    data = w.readframes(w.getnframes())
    pad = int(target * rate) - len(data) // (nchan * sw)
    if pad > 0:
        data = data + (b"\x00" * (nchan * sw)) * pad
    with wave.open(dst, "w") as w:
        w.setnchannels(nchan)
        w.setsampwidth(sw)
        w.setframerate(rate)
        w.writeframes(data)
    print(f"s5.wav: {len(data)/(rate*nchan*sw):.3f}s")

# Clean up temp files
for f in os.listdir(d):
    if f.endswith(".txt") or f == "s5_new.wav" or f.endswith("_test.wav") or f == ".wav":
        os.remove(os.path.join(d, f))
        print(f"Removed {f}")
