import { useEffect, useState } from "react";
import "./SlideDeckWidget.css";

export interface SlideItem {
  title: string;
  bullets: string[];
  notes?: string;
}

interface SlideDeckWidgetProps {
  title?: string;
  slides?: SlideItem[];
  filePath?: string;
}

export default function SlideDeckWidget({
  title = "PPT 演示文稿预览",
  slides: defaultSlides,
  filePath,
}: SlideDeckWidgetProps) {
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [loading, setLoading] = useState(!!filePath);
  const [error, setError] = useState<string | null>(null);
  const [realSlides, setRealSlides] = useState<SlideItem[] | null>(null);

  useEffect(() => {
    if (!filePath) return;
    setLoading(true);
    setError(null);
    fetch(`/api/preview?path=${encodeURIComponent(filePath)}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.error) {
          setError(data.error);
        } else if (data.text) {
          // 结构化提炼 pptx text 内容为 slides
          const rawText: string = data.text;
          const blocks = rawText.split(/\n(?=Slide|\f|---|\n\n)/i).filter((b) => b.trim().length > 0);
          const parsed: SlideItem[] = blocks.map((blk, idx) => {
            const lines = blk.trim().split("\n").filter((l) => l.trim());
            const slideTitle = lines[0]?.replace(/^(Slide\s*\d+:?|#+)\s*/i, "") || `Slide ${idx + 1}`;
            const bullets = lines.slice(1).map((l) => l.replace(/^[-*•]\s*/, ""));
            return {
              title: slideTitle,
              bullets: bullets.length > 0 ? bullets : [lines[0] || "幻灯片内容"],
            };
          });
          setRealSlides(parsed.length > 0 ? parsed : [{ title: "幻灯片预览", bullets: [rawText] }]);
        } else {
          setError("未能在该演示文稿中提取到文字图层");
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

  const displaySlides = realSlides || defaultSlides || [
    { title: "幻灯片预览", bullets: ["暂无可展示卡片"] }
  ];
  const slide = displaySlides[currentSlideIndex] ?? displaySlides[0];
  const filename = filePath ? filePath.split("/").pop() : title;

  return (
    <div className="slide-deck-widget">
      <div className="slide-deck-header">
        <div className="slide-deck-title">
          <span>🎨</span>
          <span>{filename}</span>
        </div>
        <div className="slide-deck-controls">
          <button
            disabled={currentSlideIndex === 0 || loading || !!error}
            onClick={() => setCurrentSlideIndex((prev) => Math.max(0, prev - 1))}
            className="slide-nav-btn"
          >
            ◀ 上一页
          </button>
          <span className="slide-page-indicator">
            {currentSlideIndex + 1} / {displaySlides.length}
          </span>
          <button
            disabled={currentSlideIndex === displaySlides.length - 1 || loading || !!error}
            onClick={() => setCurrentSlideIndex((prev) => Math.min(displaySlides.length - 1, prev + 1))}
            className="slide-nav-btn"
          >
            下一页 ▶
          </button>
          {filePath && (
            <button className="slide-open-btn" onClick={handleOpen}>
              ↗ 打开 PPT
            </button>
          )}
        </div>
      </div>

      <div className="slide-card-container">
        {loading ? (
          <div style={{ padding: "40px", textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
            ⏳ 正在解析 PPT 幻灯片...
          </div>
        ) : error ? (
          <div style={{ padding: "30px 16px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
            <div style={{ fontSize: 24 }}>⚠️</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>{error}</div>
            <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>无法预览该格式，你可以直接在本地应用中打开</div>
            {filePath && (
              <button className="slide-open-btn" onClick={handleOpen} style={{ marginTop: 6 }}>
                ↗ 打开原文件
              </button>
            )}
          </div>
        ) : (
          <div className="slide-card">
            <div className="slide-card-header">
              <span className="slide-number-badge">Slide {currentSlideIndex + 1}</span>
              <div className="slide-title">{slide.title}</div>
            </div>
            <ul className="slide-bullets">
              {slide.bullets.map((bullet, idx) => (
                <li key={idx}>{bullet}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
