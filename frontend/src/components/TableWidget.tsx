import { useEffect, useState } from "react";
import "./TableWidget.css";

interface TableWidgetProps {
  title?: string;
  columns?: string[];
  data?: Record<string, any>[];
  rawText?: string;
  filePath?: string;
}

export default function TableWidget({ title = "表格数据", columns = [], data = [], rawText, filePath }: TableWidgetProps) {
  const [search, setSearch] = useState("");
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);

  const [loading, setLoading] = useState(!!filePath && data.length === 0 && !rawText);
  const [error, setError] = useState<string | null>(null);
  const [fetchedCols, setFetchedCols] = useState<string[]>([]);
  const [fetchedRows, setFetchedRows] = useState<Record<string, any>[]>([]);

  useEffect(() => {
    if (!filePath || data.length > 0 || rawText) return;
    setLoading(true);
    setError(null);
    fetch(`/api/preview?path=${encodeURIComponent(filePath)}`)
      .then((res) => res.json())
      .then((resData) => {
        if (resData.error) {
          setError(resData.error);
        } else if (resData.sheets && resData.sheets.length > 0) {
          const sheet = resData.sheets[0];
          if (sheet.rows && sheet.rows.length > 0) {
            const head: string[] = sheet.rows[0].map((c: any) => String(c ?? ""));
            const rows: Record<string, any>[] = sheet.rows.slice(1).map((r: any[]) => {
              const obj: Record<string, any> = {};
              head.forEach((col, idx) => {
                obj[col] = r[idx] ?? "";
              });
              return obj;
            });
            setFetchedCols(head);
            setFetchedRows(rows);
          } else {
            setError("表格工作表中暂无有效行记录");
          }
        } else {
          setError("未能在此表格文件中解析出工作表");
        }
      })
      .catch((e) => setError(`表格加载失败: ${e.message}`))
      .finally(() => setLoading(false));
  }, [filePath, data, rawText]);

  const handleOpen = () => {
    if (!filePath) return;
    fetch(`/api/open?path=${encodeURIComponent(filePath)}`).catch(() => {
      window.open(`file://${filePath}`);
    });
  };

  // 解析简易 CSV/TSV 如果没有提供 structured data
  let displayColumns = fetchedCols.length > 0 ? fetchedCols : columns;
  let displayRows = fetchedRows.length > 0 ? fetchedRows : data;

  if (displayRows.length === 0 && rawText) {
    const lines = rawText.trim().split("\n").filter(Boolean);
    if (lines.length > 0) {
      displayColumns = lines[0].split(/[,|\t]/).map((c) => c.trim().replace(/^["']|["']$/g, ""));
      displayRows = lines.slice(1).map((line) => {
        const cells = line.split(/[,|\t]/).map((c) => c.trim().replace(/^["']|["']$/g, ""));
        const rowObj: Record<string, string> = {};
        displayColumns.forEach((col, idx) => {
          rowObj[col] = cells[idx] ?? "";
        });
        return rowObj;
      });
    }
  }

  // 搜索过滤
  const filteredRows = displayRows.filter((row) =>
    Object.values(row).some((val) => String(val).toLowerCase().includes(search.toLowerCase()))
  );

  // 排序
  if (sortCol) {
    filteredRows.sort((a, b) => {
      const valA = a[sortCol] ?? "";
      const valB = b[sortCol] ?? "";
      if (typeof valA === "number" && typeof valB === "number") {
        return sortAsc ? valA - valB : valB - valA;
      }
      return sortAsc
        ? String(valA).localeCompare(String(valB))
        : String(valB).localeCompare(String(valA));
    });
  }

  const handleHeaderClick = (col: string) => {
    if (sortCol === col) {
      setSortAsc(!sortAsc);
    } else {
      setSortCol(col);
      setSortAsc(true);
    }
  };

  return (
    <div className="table-widget">
      <div className="table-widget-header">
        <div className="table-widget-title">
          <span>📊</span>
          <span>{title}</span>
          <span className="table-row-count">({filteredRows.length} 行)</span>
        </div>
        <div className="table-widget-actions">
          <input
            type="text"
            className="table-search-input"
            placeholder="在表格中搜索..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {filePath && (
            <button
              className="table-float-btn"
              onClick={handleOpen}
              title="打开原文件"
            >
              ↗ 打开
            </button>
          )}
        </div>
      </div>

      <div className="table-widget-body">
        {loading ? (
          <div style={{ padding: "30px", textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
            ⏳ 正在解析 Excel / CSV 表格数据...
          </div>
        ) : error ? (
          <div style={{ padding: "24px 16px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <div style={{ fontSize: 24 }}>⚠️</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>{error}</div>
            <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>无法在线预览该表格，你可以直接用系统应用打开</div>
            {filePath && (
              <button className="table-float-btn" onClick={handleOpen} style={{ marginTop: 4 }}>
                ↗ 打开原文件
              </button>
            )}
          </div>
        ) : displayColumns.length === 0 ? (
          <div className="table-empty">暂无有效表格数据</div>
        ) : (
          <table className="gen-table">
            <thead>
              <tr>
                {displayColumns.map((col) => (
                  <th key={col} onClick={() => handleHeaderClick(col)} className="sortable-th">
                    {col} {sortCol === col ? (sortAsc ? "▲" : "▼") : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredRows.slice(0, 100).map((row, idx) => (
                <tr key={idx}>
                  {displayColumns.map((col) => (
                    <td key={col}>{String(row[col] ?? "")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {filteredRows.length > 100 && (
        <div className="table-widget-footer">仅展示前 100 条记录，更多数据请打开完整表格查看</div>
      )}
    </div>
  );
}
