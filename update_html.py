import re

path = r'D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

new_script = """  <script>
    window.__timelines = window.__timelines || {};
    const tl = gsap.timeline({ paused: true, defaults: { ease: "power2.out" } });

    // BGM
    tl.to("#bgm", { volume: 0.06, duration: 1 }, 0);

    // 钩子动画 (0 - 9.163s)
    tl.to("#hook-title", { opacity: 1, y: 0, duration: 0.8 }, 0.3);
    tl.to("#hook-sub", { opacity: 1, y: 0, duration: 0.7 }, 1.2);
    tl.to("#hook-title", { opacity: 0, duration: 0.4 }, 8.5);
    tl.to("#hook-sub", { opacity: 0, duration: 0.4 }, 8.5);

    // 01 — 三条线决策板 (offset +9.163)
    tl.fromTo("#v2-img-1", { opacity: 0, scale: 1.045 }, { opacity: .94, scale: 1, duration: .6 }, 9.163);
    tl.to("#s1-content", { opacity: 1, duration: 0.35 }, 9.163);
    tl.to("#s1-title", { opacity: 1, y: 0, duration: 0.55 }, 9.243);
    tl.to("#s1-line-1", { scaleX: 1, duration: 0.65 }, 9.513);
    tl.to("#s1-line-2", { scaleX: 1, duration: 0.65 }, 10.113);
    tl.to("#s1-line-3", { scaleX: 1, duration: 0.65 }, 10.713);
    tl.to("#s1-content", { opacity: 0, duration: 0.28 }, 12.613);

    // 02 — 数据边界 (offset +9.163)
    tl.fromTo("#v2-img-2", { opacity: 0, scale: 1.045 }, { opacity: .94, scale: 1, duration: .6 }, 12.916);
    tl.to("#s2-content", { opacity: 1, duration: 0.35 }, 12.916);
    tl.to("#s2-boundary-line", { scaleY: 1, duration: 0.55 }, 13.316);
    tl.to("#s2-packet", { opacity: 1, x: 0, duration: 0.22 }, 13.716);
    tl.to("#s2-packet", { x: 430, duration: 0.95 }, 13.986);
    tl.to("#s2-packet", { x: 0, opacity: 0.15, duration: 0.75 }, 14.986);
    tl.to("#s2-local", { opacity: 1, duration: 0.4 }, 15.216);
    tl.to("#s2-local", { scale: 1.015, duration: 0.25 }, 15.646);
    tl.to("#s2-content", { opacity: 0, duration: 0.28 }, 18.216);

    // 03 — 内存包络 (offset +9.163)
    tl.fromTo("#v2-img-3", { opacity: 0, scale: 1.045 }, { opacity: .94, scale: 1, duration: .6 }, 18.48);
    tl.to("#s3-content", { opacity: 1, duration: 0.35 }, 18.48);
    tl.to("#s3-weights", { opacity: 1, scale: 1, duration: 0.5 }, 18.88);
    tl.to("#s3-context", { opacity: 1, scale: 1, duration: 0.52 }, 19.46);
    tl.to("#s3-kv", { opacity: 1, scale: 1, duration: 0.55 }, 20.08);
    tl.to("#s3-threshold", { scaleX: 1, duration: 0.65 }, 20.88);
    tl.to("#s3-16gb", { opacity: 1, duration: 0.35 }, 21.24);
    tl.to("#s3-content", { opacity: 0, duration: 0.28 }, 23.76);

    // 04 — 并发队列 (offset +9.163)
    tl.fromTo("#v2-img-4", { opacity: 0, scale: 1.045 }, { opacity: .94, scale: 1, duration: .6 }, 24.055);
    tl.to("#s4-content", { opacity: 1, duration: 0.35 }, 24.055);
    tl.fromTo(".req", { opacity: 0, y: -14 }, { opacity: 1, y: 0, duration: 0.32, stagger: 0.17 }, 24.505);
    tl.to("#s4-batch-fill", { scaleX: 1, duration: 0.75 }, 26.205);
    tl.to("#s4-vllm", { opacity: 1, duration: 0.35 }, 26.905);
    tl.to("#s4-content", { opacity: 0, duration: 0.28 }, 31.778);

    // 05 — 决策路由 (offset +9.163)
    tl.fromTo("#v2-img-5", { opacity: 0, scale: 1.045 }, { opacity: .94, scale: 1, duration: .6 }, 31.778);
    tl.to("#s5-content", { opacity: 1, duration: 0.35 }, 31.778);
    tl.to("#s5-line-a", { scaleX: 1, duration: 0.55 }, 32.158);
    tl.to("#s5-line-b", { scaleX: 1, duration: 0.55 }, 32.538);
    tl.to("#s5-line-c", { scaleX: 1, duration: 0.55 }, 32.918);
    tl.to("#s5-line-d", { scaleX: 1, duration: 0.55 }, 33.298);
    tl.to("#s5-card-a", { opacity: 1, x: 0, duration: 0.45 }, 33.708);
    tl.to("#s5-card-b", { opacity: 1, x: 0, duration: 0.45 }, 34.418);
    tl.to("#s5-cost", { opacity: 1, y: 0, duration: 0.45 }, 35.418);
    tl.to("#s5-final", { opacity: 1, y: 0, duration: 0.5 }, 36.218);
    tl.to("#s5-final", { scale: 1.01, duration: 0.55 }, 37.268);
    tl.to("#bgm", { volume: 0, duration: 0.5 }, 38.668);
    tl.to("#s5-content", { opacity: 0, duration: 0.35 }, 38.718);

    tl.seek(0);
    window.__timelines["local-llm-3lines"] = tl;
  </script>"""

pattern = r'<script>\s*window\.__timelines[\s\S]*?</script>'
content = re.sub(pattern, new_script, content)
content = content.replace('16GB', '16G')

with open(path, 'w', encoding='utf-8') as f:
    f.write(content)

print('HTML updated successfully')
