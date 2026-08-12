import { useStore } from "../store/useStore";
import { X, Plus, Sparkles, Folder } from "lucide-react";
import "./SessionTabBar.css";

export function SessionTabBar() {
  const {
    openSessionIds,
    currentConvId,
    conversations,
    workspaces,
    selectConversation,
    closeSessionTab,
    createConversation,
    resetToWelcome,
  } = useStore();

  if (openSessionIds.length === 0) return null;

  return (
    <div className="session-tab-bar">
      <div className="session-tabs-scroll">
        {openSessionIds.map((id) => {
          const conv = conversations.find((c) => c.id === id);
          const title = conv?.title || "未命名会话";
          const isActive = currentConvId === id;
          const status = conv?.status || "idle";
          const ws = workspaces.find((w) => w.id === conv?.workspaceId);

          return (
            <div
              key={id}
              className={`session-tab-item ${isActive ? "active" : ""}`}
              onClick={() => selectConversation(id)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeSessionTab(id);
                }
              }}
              title={conv?.title ? `${title} ${ws ? `(${ws.name})` : ""}` : title}
            >
              {status === "running" && <span className="tab-status-dot running" />}
              {status === "done" && <span className="tab-status-dot done" />}
              {status === "failed" && <span className="tab-status-dot failed" />}
              
              <span className="tab-title">{title}</span>

              {ws && (
                <span className="tab-workspace-badge" title={ws.dirPath}>
                  <Folder size={10} />
                  {ws.name}
                </span>
              )}

              <button
                className="tab-close-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  closeSessionTab(id);
                }}
                title="关闭标签页"
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>

      <button
        className="new-tab-btn"
        onClick={() => createConversation()}
        title="新建会话标签页"
      >
        <Plus size={14} />
      </button>

      <button
        className="welcome-tab-btn"
        onClick={() => resetToWelcome()}
        title="回到工作空间控制台"
      >
        <Sparkles size={13} />
        <span>控制台</span>
      </button>
    </div>
  );
}
