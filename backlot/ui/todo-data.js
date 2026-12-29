import { stageLabel } from "/ui/lib.js";

export function todoItems(s) {
  const items = [];
  for (const st of s.stages) {
    const label = stageLabel(st.name);
    if (st.status === "awaiting_human") {
      items.push({ stage: st.name, label, kind: "等待审批", text: "在聊天中回复审批意见后继续" });
    } else if (st.status === "in_progress" && st.stalled) {
      items.push({
        stage: st.name, label, kind: "可能停滞",
        text: `${st.stalled_minutes} 分钟无活动，建议向代理询问状态`,
      });
    } else if (st.status === "in_progress") {
      const done = st.partial_progress && st.partial_progress.completed_scene_ids;
      items.push({
        stage: st.name, label, kind: "进行中",
        text: Array.isArray(done) ? `${done.length} 个场景已完成` : "代理正在推进该阶段",
      });
    } else if (st.status === "failed") {
      items.push({
        stage: st.name, label, kind: "失败",
        text: st.error ? String(st.error).slice(0, 120) : "阶段失败，需要处理",
      });
    }
  }
  return items;
}
