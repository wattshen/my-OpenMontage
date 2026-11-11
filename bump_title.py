import re

path = r"D:\code\my-openmontage\projects\local-llm-deployment-30s\hyperframes\index.html"
html = open(path, encoding="utf-8").read()

# Bigger title: 72 -> 96px, add letter-spacing, stronger shadow
html = html.replace(
    ".hook-title { font-size: 72px; font-weight: 800; color: #ffffff; text-shadow: 0 2px 12px rgba(0,0,0,.9), 0 1px 3px rgba(0,0,0,.6); opacity: 1; }",
    ".hook-title { font-size: 96px; font-weight: 900; color: #ffffff; letter-spacing: .02em; text-shadow: 0 4px 20px rgba(0,0,0,1), 0 0 60px rgba(0,0,0,.6); opacity: 1; }")

# Subtitle slightly bigger too
html = html.replace(
    ".hook-sub { font-size: 34px; color: rgba(244,241,234,.92); text-shadow: 0 2px 8px rgba(0,0,0,.9); margin-top: 28px; opacity: 1; }",
    ".hook-sub { font-size: 40px; color: rgba(244,241,234,.95); text-shadow: 0 3px 12px rgba(0,0,0,1); margin-top: 32px; opacity: 1; }")

open(path, "w", encoding="utf-8").write(html)
print("Title: 96px/900 weight + strong shadow, Sub: 40px")
