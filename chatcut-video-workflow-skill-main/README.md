# ChatCut Video Workflow Skill

这是一个用于 Codex / WorkBuddy 的 ChatCut 视频制作 Skill，帮助 Agent 按“先方案、后执行”的方式完成口播精剪、爆款视频拆解、画面包装、封面生成和导出前检查。

它把 ChatCut 视频制作约束成一套稳定流程：先分析方案，再执行剪辑；先确认画面，再处理声音；每次修改都说明位置、目标、画面方式和不要改什么。

普通一句“帮我剪视频”很容易让 Agent 直接改时间线。这个 Skill 的目标是让 Agent 先读项目、先拆解参考、先写方案，确认之后再进入执行，减少反复返工。

## 适用场景

- 中文口播视频精剪
- 教程、产品演示、AI 工具测评视频包装
- 爆款视频链接 / 对标视频节奏拆解
- 人物、大字、MG、屏录之间的画面编排
- 封面生成与导出前验收

## 安装

把本仓库克隆到你的 Codex Skill 目录：

```powershell
git clone https://github.com/li845276863-tech/chatcut-video-workflow-skill.git "$env:USERPROFILE\.codex\skills\chatcut-video-workflow-skill"
```

## 使用

在 Codex 或 WorkBuddy 中调用：

```text
Use $chatcut-video-workflow-skill to plan and execute a polished ChatCut talking-head video.
```

也可以先给一个爆款视频链接，让 Agent 先拆解再提方案：

```text
用 $chatcut-video-workflow-skill，先拆解这个爆款视频链接的前三秒钩子、节奏、画面结构和字幕方式，再结合我的素材给出一份修改方案，先不要执行。
```

也可以直接描述任务，例如：

```text
用 ChatCut 口播视频工作流，先读取当前时间线和素材，给我一份按秒数列出的画面方案，先不要执行。
```

## 文件结构

```text
.
├── SKILL.md
└── agents/
    └── openai.yaml
```

## License

MIT
