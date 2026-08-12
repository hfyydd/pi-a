import { useState } from "react";
import { useStore } from "../store/useStore";
import { FileText, Copy, Check } from "lucide-react";
import "./DiffReviewWidget.css";

function computeLineDiff(oldStr: string, newStr: string) {
  const oldLines = oldStr ? oldStr.split("\n") : [];
  const newLines = newStr ? newStr.split("\n") : [];

  const result: Array<{ type: "add" | "delete" | "same"; oldLineNo?: number; newLineNo?: number; content: string }> = [];

  let i = 0;
  let j = 0;

  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      result.push({ type: "same", oldLineNo: i + 1, newLineNo: j + 1, content: oldLines[i] });
      i++;
      j++;
    } else if (j < newLines.length && (!oldLines[i] || !oldLines.slice(i).includes(newLines[j]))) {
      result.push({ type: "add", newLineNo: j + 1, content: newLines[j] });
      j++;
    } else if (i < oldLines.length) {
      result.push({ type: "delete", oldLineNo: i + 1, content: oldLines[i] });
      i++;
    }
  }

  return result;
}

export function DiffReviewWidget() {
  const { fileDiffs, activeDiffId, setActiveDiffId } = useStore();
  const [copied, setCopied] = useState(false);

  if (fileDiffs.length === 0) {
    return (
      <div className="diff-empty-state">
        <div className="diff-empty-icon">🔍</div>
        <div className="diff-empty-title">暂无代码/文档变动纪录</div>
        <div className="diff-empty-sub">Agent 执行 write_file 或编辑操作时将在此实时显示 Diff 对比</div>
      </div>
    );
  }

  const currentDiff = fileDiffs.find((d) => d.id === activeDiffId) || fileDiffs[0];
  const lineDiffs = computeLineDiff(currentDiff.oldContent, currentDiff.newContent);

  const addCount = lineDiffs.filter((l) => l.type === "add").length;
  const delCount = lineDiffs.filter((l) => l.type === "delete").length;

  const handleCopy = () => {
    const header = `--- a/${currentDiff.path}\n+++ b/${currentDiff.path}\n`;
    const body = lineDiffs
      .map((l) => (l.type === "add" ? `+${l.content}` : l.type === "delete" ? `-${l.content}` : ` ${l.content}`))
      .join("\n");
    navigator.clipboard.writeText(header + body);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="diff-review-widget">
      {/* 变动历史列表择选器 */}
      <div className="diff-selector-bar">
        {fileDiffs.map((item) => {
          const filename = item.path.split("/").pop() || item.path;
          const isSelected = item.id === currentDiff.id;
          return (
            <button
              key={item.id}
              className={`diff-select-chip ${isSelected ? "selected" : ""}`}
              onClick={() => setActiveDiffId(item.id)}
            >
              <FileText size={12} />
              <span>{filename}</span>
            </button>
          );
        })}
      </div>

      {/* 当前文件 Diff 头部 */}
      <div className="diff-header">
        <div className="diff-file-info">
          <span className="diff-filepath" title={currentDiff.path}>
            {currentDiff.path}
          </span>
          <div className="diff-stats">
            <span className="stat-add">+{addCount}</span>
            <span className="stat-del">-{delCount}</span>
          </div>
        </div>

        <button className="diff-copy-btn" onClick={handleCopy} title="复制 Patch">
          {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
          <span>{copied ? "已复制" : "复制 Diff"}</span>
        </button>
      </div>

      {/* 逐行比对画布 */}
      <div className="diff-canvas">
        {lineDiffs.map((line, idx) => (
          <div key={idx} className={`diff-line line-${line.type}`}>
            <div className="line-num old-num">{line.oldLineNo || ""}</div>
            <div className="line-num new-num">{line.newLineNo || ""}</div>
            <div className="line-prefix">
              {line.type === "add" ? "+" : line.type === "delete" ? "-" : " "}
            </div>
            <div className="line-content">{line.content}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
