import { useEffect, useState } from "react";
import "./DocPreviewWidget.css";

interface DocPreviewWidgetProps {
  title?: string;
  sections?: { heading: string; body: string }[];
  filePath?: string;
}

export default function DocPreviewWidget({
  title = "Word 文档预览",
  sections,
  filePath,
}: DocPreviewWidgetProps) {
  const [loading, setLoading] = useState(!!filePath);
  const [error, setError] = useState<string | null>(null);
  const [htmlData, setHtmlData] = useState<string | null>(null);
  const [textData, setTextData] = useState<string | null>(null);

  useEffect(() => {
    if (!filePath) return;
    setLoading(true);
    setError(null);
    fetch(`/api/preview?path=${encodeURIComponent(filePath)}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.error) {
          setError(data.error);
        } else if (data.html) {
          setHtmlData(data.html);
        } else if (data.text) {
          setTextData(data.text);
        } else {
          setError("未能在该文档中提取有效预览内容");
        }
      })
      .catch((e) => setError(`预览加载失败: ${e.message}`))
      .finally(() => setLoading(false));
  }, [filePath]);

  const handleOpen = () => {
    if (!filePath) return;
    fetch(`/api/open?path=${encodeURIComponent(filePath)}`).catch(() => {
      window.open(`file://${filePath}`);
    });
  };

  const filename = filePath ? filePath.split("/").pop() : title;

  return (
    <div className="doc-preview-widget">
      <div className="doc-preview-header">
        <div className="doc-preview-title">
          <span>📄</span>
          <span>{filename}</span>
        </div>
        {filePath && (
          <button className="doc-open-btn" onClick={handleOpen}>
            ↗ 打开 Word 文档
          </button>
        )}
      </div>

      <div className="doc-page-paper">
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
            ⏳ 正在加载 Word 文档预览...
          </div>
        ) : error ? (
          <div style={{ padding: "24px 16px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
            <div style={{ fontSize: 24 }}>⚠️</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>{error}</div>
            <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>无法预览该格式，你可以直接在本地应用中打开</div>
            {filePath && (
              <button className="doc-open-btn" onClick={handleOpen} style={{ marginTop: 6 }}>
                ↗ 打开原文件
              </button>
            )}
          </div>
        ) : htmlData ? (
          <div
            className="doc-rendered-html"
            dangerouslySetInnerHTML={{ __html: htmlData }}
            style={{ fontSize: 13, lineHeight: 1.6, color: "var(--text)" }}
          />
        ) : textData ? (
          <div style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.6, color: "var(--text)" }}>
            {textData}
          </div>
        ) : sections && sections.length > 0 ? (
          <>
            <div className="doc-page-title">{title}</div>
            {sections.map((sec, idx) => (
              <div key={idx} className="doc-sec">
                <div className="doc-sec-heading">{sec.heading}</div>
                <div className="doc-sec-body">{sec.body}</div>
              </div>
            ))}
          </>
        ) : (
          <div style={{ padding: "20px", textAlign: "center", color: "var(--text-3)", fontSize: 12 }}>
            (空文档或无可展示内容)
          </div>
        )}
      </div>
    </div>
  );
}
