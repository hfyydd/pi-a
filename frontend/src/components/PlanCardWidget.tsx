import { useState } from "react";
import { useStore } from "../store/useStore";
import { CheckCircle2, Play, Edit3, ChevronRight } from "lucide-react";
import "./PlanCardWidget.css";

interface PlanCardWidgetProps {
  content: string;
}

export default function PlanCardWidget({ content }: PlanCardWidgetProps) {
  const { setMode, sendMessage, mode } = useStore();
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>({});
  const [showAdjust, setShowAdjust] = useState(false);
  const [adjustText, setAdjustText] = useState("");

  // 从 content 解析出步骤列表
  const rawLines = content.split("\n");
  const steps: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (/^(?:\d+\.|\*|-|\[[ xX]\]|\d+-[A-Za-z0-9]+)\s+/.test(trimmed)) {
      const cleanStep = trimmed.replace(/^(?:\d+\.|\*|-|\[[ xX]\])\s*/, "");
      if (cleanStep.length > 2 && !cleanStep.startsWith("#")) {
        steps.push(cleanStep);
      }
    }
  }

  const handleToggle = (idx: number) => {
    setCheckedMap((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const handleApprove = () => {
    setMode("craft");
    sendMessage("已批准计划，请开始执行上述方案。");
  };

  const handleSendAdjust = () => {
    if (!adjustText.trim()) return;
    sendMessage(`请按以下意见调整计划：${adjustText.trim()}`);
    setAdjustText("");
    setShowAdjust(false);
  };

  return (
    <div className="plan-card-widget">
      <div className="plan-card-header">
        <div className="plan-card-title">
          <CheckCircle2 size={16} className="plan-title-icon" />
          <span>Plan 计划方案</span>
          <span className="plan-badge">{mode.toUpperCase()} 模式</span>
        </div>
      </div>

      <div className="plan-card-steps">
        {steps.length === 0 ? (
          <div className="plan-raw-content">{content}</div>
        ) : (
          steps.map((st, idx) => {
            const isChecked = !!checkedMap[idx];
            return (
              <div
                key={idx}
                className={`plan-step-item ${isChecked ? "checked" : ""}`}
                onClick={() => handleToggle(idx)}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => {}}
                  className="plan-step-checkbox"
                />
                <span className="plan-step-num">Step {idx + 1}</span>
                <span className="plan-step-text">{st}</span>
              </div>
            );
          })
        )}
      </div>

      <div className="plan-card-actions">
        <button className="plan-btn approve" onClick={handleApprove}>
          <Play size={14} />
          <span>批准并执行 (切换到 Craft 模式)</span>
        </button>

        <button
          className="plan-btn adjust"
          onClick={() => setShowAdjust(!showAdjust)}
        >
          <Edit3 size={13} />
          <span>调整计划</span>
        </button>
      </div>

      {showAdjust && (
        <div className="plan-adjust-box">
          <textarea
            className="plan-adjust-input"
            value={adjustText}
            onChange={(e) => setAdjustText(e.target.value)}
            placeholder="请输入对计划的修正意见或额外约束..."
            rows={2}
          />
          <button className="plan-adjust-submit" onClick={handleSendAdjust}>
            <span>发送修正指令</span>
            <ChevronRight size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
