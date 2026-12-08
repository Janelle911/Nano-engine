# NanoEngine MCP Server — cho OpenCode / AI agent bên ngoài

Server MCP (Model Context Protocol) qua **stdio**, không cần dependency.
OpenCode (hoặc agent tương thích MCP khác) sinh tiến trình này và điều khiển
project NanoEngine bằng tool: đọc/sửa cảnh, node, script, node graph, UI layout,
build web/APK, chạy test tự động.

## Chạy thử bằng tay

```bash
cd game-engine-prototype
node mcp/server.mjs            # mặc định projects/ trong repo
node mcp/server.mjs --projects ~/storage/shared/Documents/NanoEngine/projects
```

Gõ thử một dòng JSON-RPC (mỗi dòng một message):

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"0"}}}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
```

## Cấu hình OpenCode (Termux)

Thêm vào `opencode.json` ở thư mục bạn chạy OpenCode (hoặc
`~/.config/opencode/opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "nanoengine": {
      "type": "local",
      "command": [
        "node",
        "/data/user/0/ai.antigem/files/home/projects/game-engine-prototype/mcp/server.mjs"
      ],
      "environment": {
        "NANOENGINE_PROJECTS": "/data/user/0/ai.antigem/files/home/projects/game-engine-prototype/projects"
      },
      "enabled": true
    }
  }
}
```

Muốn agent sửa **project thật trong app** (thư mục công cộng của điện thoại),
đổi `NANOENGINE_PROJECTS` thành thư mục projects của NanoEngine, ví dụ (sau khi
chạy `termux-setup-storage`):

```
/data/data/com.termux/files/home/storage/shared/Documents/NanoEngine/projects
```

Rồi khởi động lại OpenCode. Trong phiên chat, agent sẽ thấy các tool
`nanoengine_*` (project_list, node_add, script_write, build_web, ...).

## Danh sách tool (25)

| Nhóm | Tool | Ghi chú |
|---|---|---|
| Project | `project_list`, `project_read` | Chỉ metadata gọn, không dump toàn bộ scene |
| Cảnh | `scene_list`, `scene_create`, `scene_set_main`, `scene_switch` | Mỗi cảnh có settings riêng (gravity, nền, hướng…) |
| Node | `node_list`, `node_read`, `node_add`, `node_update`, `node_delete`, `node_duplicate` | Duplicate nhân bản cả cây con cháu |
| Script | `script_list`, `script_read`, `script_write`, `script_delete` | `script_write` kiểm tra cú pháp trước khi ghi; có `attachNodeId` để gắn vào node |
| Graph | `graph_list`, `graph_read`, `graph_write` | JSON Rete v1 nguyên văn |
| UI | `ui_list`, `ui_read`, `ui_write` | UI layout dùng chung mọi cảnh |
| Build | `build_web`, `build_apk` | Chỉ chạy khi được yêu cầu rõ ràng |
| Test | `run_tests` | Chạy `node tests/run.mjs` |

Tham số chung: mọi tool đọc/sửa cảnh đều nhận `sceneId` tùy chọn —
không truyền thì dùng **cảnh chính**, thiếu nữa thì cảnh đầu tiên.

## Lưu ý quan trọng

- **Đóng editor (hoặc tải lại trang) trước khi để agent sửa project đang mở.**
  Editor không tự nạp thay đổi từ ngoài; autosave của editor có thể ghi đè
  những gì agent vừa sửa nếu cả hai cùng làm việc trên một project.
- Mọi lần ghi đều nguyên tử (ghi file tạm rồi rename) và giữ cấu trúc file
  `_scenes` / `_activeScene` / `_mainScene` nhất quán với editor.
- `build_web` / `build_apk` chỉ dùng được khi thư mục projects nằm trong repo
  (builder cần `android/template.apk`). Khi trỏ `--projects` ra ngoài repo,
  các tool còn lại vẫn hoạt động, riêng build sẽ báo lỗi rõ ràng.
- Server ghi log ra stderr, stdout dành riêng cho giao thức MCP — đừng thêm
  `console.log` vào server.

## Dùng ngay trong AntiGem

AntiGem chạy OpenCode sẵn trong app. Trên máy này đã đăng ký sẵn server ở
config global `~/.config/opencode/opencode.json` (đường dẫn tuyệt đối tới
`mcp/server.mjs` trong repo) và config theo thư mục `opencode.json` ngay
trong repo (đường dẫn tương đối `./mcp/server.mjs` — dùng khi khởi động
OpenCode từ thư mục repo).

Lưu ý: MCP được nạp lúc **khởi động phiên** — phiên đang mở sẽ không có thêm
tool giữa chừng. Mở một phiên OpenCode mới trong AntiGem (tại thư mục
`game-engine-prototype`) thì các tool `nanoengine_*` sẽ xuất hiện trong
danh sách tool của agent.
