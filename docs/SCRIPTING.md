# Scripting (JavaScript)

Script là một đoạn JavaScript gắn vào node, chạy **mỗi frame khi game đang chạy**
(play mode). Script lưu trong `scene.json`:

```json
{
  "scripts": {
    "wander": "n.x = Math.cos(time * 0.9) * 300;"
  },
  "nodes": [{ "id": "drone", "script": "wander" }]
}
```

Node tham chiếu script theo tên (`node.script`). Cùng một script có thể gắn cho
nhiều node.

## Chữ ký hàm

Mỗi script được biên dịch thành:

```js
function (n, dt, time, api, vars, engine) { "use strict"; /* code của bạn */ }
```

| Tham số | Ý nghĩa |
|---|---|
| `n` | Node đang gắn script (object sống của scene) |
| `dt` | Delta time của frame, tính bằng giây (đã nhân time scale) |
| `time` | Thời gian chạy game đã trôi qua, tính bằng giây |
| `api` | Các hàm tiện ích (xem dưới) |
| `vars` | Object bền theo từng node trong một lần chơi (state riêng của script) |
| `engine` | Instance `Engine` (xem dưới) |

## `api`

### Math

| Hàm | Kết quả |
|---|---|
| `api.clamp(v, a, b)` | Kẹp `v` trong `[a, b]` |
| `api.lerp(a, b, t)` | Nội suy tuyến tính `a → b` theo `t` |
| `api.rand(min, max)` | Số ngẫu nhiên trong khoảng (mặc định 0..1) |
| `api.wrap(v, min, max)` | Bọc vòng giá trị |
| `api.toward(a, b, step)` | Tiến `a` về `b` tối đa `step` |
| `api.approach(a, b, step)` | Như `toward` (tên quen thuộc hơn) |
| `api.dist(ax, ay, bx, by)` | Khoảng cách 2 điểm |
| `api.angle(ax, ay, bx, by)` | Góc từ A tới B, **độ** |
| `api.deg(r)` / `api.rad(d)` | Đổi radian ↔ độ |
| `api.sign(v)` | −1 / 0 / 1 |
| `api.smoothstep(t)` | Làm mượt `t` (0..1) |
| `api.remap(v, inMin, inMax, outMin, outMax)` | Đổi thang giá trị |
| `api.chance(p)` | `true` ngẫu nhiên với xác suất `p` |
| `api.pick(arr)` | Phần tử ngẫu nhiên của mảng |

### Input

| Hàm | Kết quả |
|---|---|
| `api.keyDown(name)` | Phím đang giữ (vd `"ArrowRight"`, `" "`) |
| `api.keyPressed(name)` | Phím vừa bấm trong frame này |
| `api.pointer()` | `{ x, y, down, worldX, worldY }` |
| `api.touch()` | Touch đầu tiên `{ x, y, worldX, worldY }` hoặc `null` |

### UI (layout đang hoạt động)

| Hàm | Kết quả |
|---|---|
| `api.ui(idOrName)` | Phần tử UI theo id hoặc tên |
| `api.uiValue(idOrName)` | `value` của UI (slider, toggle, input…) |
| `api.uiText(idOrName)` | `text` của UI |
| `api.findUI(idOrName)` | Như `api.ui` |
| `api.createUI(cfg)` | Tạo UI runtime: `{ type, id?, x, y, w, h, text, color… }` → element |
| `api.deleteUI(idOrName)` | Xoá UI element |
| `api.joystick(idOrName)` | `{ x, y, pressed }` của joystick (hoặc `null`) |
| `api.hide(idOrName)` | Ẩn UI element hoặc sprite theo id/tên |
| `api.show(idOrName)` | Hiện lại UI element hoặc sprite |
| `api.getUI(layout)` | Helper cho layout: `getX/getY/getWidth/getHeight/getDistance/getAngle(el)` và `getJoyX/getJoyY/getJoyDistance/getJoyAngle(el)` cho joystick |

### Object trong scene

| Hàm | Kết quả |
|---|---|
| `api.find(idOrName)` | Node theo id hoặc tên |
| `api.nearest(x, y, filter?)` | Node gần nhất (lọc bằng hàm `filter(node)`) |
| `api.getSprite(idOrName)` | Node sprite |
| `api.setSprite(idOrName, props)` | Sửa thuộc tính: `x, y, rotation, scale, scaleX, scaleY, color, opacity, width, height, radius, visible, vx, vy, text, fontSize` |

### Physics

| Hàm | Kết quả |
|---|---|
| `api.setVelocity(idOrName, vx, vy)` | Gán vận tốc |
| `api.addForce(idOrName, fx, fy)` | Cộng lực (chia theo `mass`) |
| `api.setGravity(idOrName, scale)` | Đổi `gravityScale` |
| `api.raycast(x1, y1, x2, y2, opts?)` | Kết quả raycast hoặc `null` |
| `api.overlap(x, y, r)` | Mảng node collision trong bán kính |

### Camera

| Hàm | Kết quả |
|---|---|
| `api.shake(intensity, duration)` | Rung camera |
| `api.zoomTo(zoom, duration)` | Zoom mượt |
| `api.flash(color, duration)` | Nháy màu |
| `api.fade(alpha, color, duration)` | Fade màn hình |

## Node `n`

Các trường hay dùng (sửa trực tiếp được):

- `n.x`, `n.y` — toạ độ local
- `n.rotation` — góc quay, **độ**
- `n.scale`, `n.scaleX`, `n.scaleY`
- `n.vx`, `n.vy` — vận tốc (engine tích phân sau khi script chạy)
- `n.color`, `n.opacity`, `n.width`, `n.height`, `n.radius`
- `n.id`, `n.name`, `n.kind`, `n.parent`, `n.world` (toạ độ world, tính lại mỗi frame)
- `n._base` — trạng thái gốc của frame (x, y, scale, rotation…)

Không nên thay cả object `n`; hãy sửa thuộc tính của nó.

## `vars`

State bền của script trong một lần chơi. `vars` được giữ qua các frame và reset
khi dừng/chạy lại game.

```js
vars.frames = (vars.frames || 0) + 1;
if (vars.frames % 60 === 0) console.log("1 giây trôi qua");
```

## `engine`

Các API hay dùng:

- `engine.getNode(id)` — tìm node theo id
- `engine.nodes` / `engine.ordered` — danh sách node
- `engine.scene` — scene hiện tại (ui, camera, scripts…)
- `engine.view` — `{ x, y, zoom }` của camera
- `engine.time`, `engine.playing`

## Ví dụ

Dao động theo sóng:

```js
vars.baseY = vars.baseY ?? n.y;
n.y = vars.baseY + Math.sin(time * 2) * 20;
n.rotation = Math.sin(time * 3) * 12;
```

Di chuyển vòng tròn (script `wander` thật trong `projects/orbit-demo`):

```js
const t = time;
n.x = Math.cos(t * 0.9) * 300;
n.y = Math.sin(t * 1.7) * 140;
n.rotation = (t * 50) % 360;
n.scale = 0.85 + 0.15 * Math.sin(t * 3);
vars.frames = (vars.frames || 0) + 1;
```

Bám theo một node khác:

```js
const player = engine.getNode("player");
if (player) {
  n.x += (player.x - n.x) * Math.min(1, dt * 4);
  n.y += (player.y - n.y) * Math.min(1, dt * 4);
}
```

## Thứ tự chạy trong một frame

1. Animation time
2. Built-in behaviors (`bob`, `orbit`, `spin`…)
3. **Scripts** (mỗi node một lần)
4. Tích phân vận tốc / physics
5. Particles
6. Node graph (visual scripting)
7. Camera follow

## Lỗi script

- Lỗi cú pháp: script không được biên dịch, hiện badge `⚠ script: SyntaxError`
  trên topbar.
- Lỗi runtime: bắt lại theo từng script, badge `⚠ script: <tên lỗi>` + log ở
  Output/console; các script khác vẫn chạy tiếp.
- Bấm badge để mở lại script đang lỗi.
- Nếu node trỏ tới script không tồn tại: `script không tồn tại`.

## Quản lý trong editor

1. Chọn node → Inspector → mục **Script**.
2. Chọn script có sẵn trong dropdown, hoặc **＋ New** để tạo mới.
3. **✎ Edit** mở editor (có số dòng, vị trí con trỏ, Save/Delete).
4. Tên script tự chuẩn hoá về `[A-Za-z0-9_]`; nếu để trống khi lưu lần đầu, tên
   được lấy theo node đang chọn.
5. Xoá script sẽ gỡ nó khỏi mọi node đang dùng.

Script thuộc về scene nên được lưu cùng project (Export JSON/ZIP cũng mang theo).

## Tilemap

Tilemap là node lưới ô: `tileset` (ảnh sheet), `tileW/tileH`, `cols/rows`, và
`tiles` (mảng phẳng `rows*cols`: `0` = trống, số `>=1` = frame tileset bắt đầu
từ 1, chuỗi = asset URL của ô đó). Gốc của tilemap là góc trên-trái.

| Hàm | Kết quả |
|---|---|
| `api.getTile(mapId, cx, cy)` | Giá trị ô (0 nếu trống/ngoài vùng) |
| `api.setTile(mapId, cx, cy, v)` | Đặt ô, trả `true` nếu thay đổi |
| `api.isTileSolid(mapId, cx, cy)` | Ô có đặc hay không |

Va chạm: đặt `solidTiles` (danh sách frame đặc, ví dụ `1,2`) hoặc tick
`Solid all` trong Inspector. `OnCollisionEnter/Stay/Exit` vẫn chạy với
target là node tilemap. `api.raycast` trúng tile đặc sẽ trả thêm
`tile: {x, y}`. Trong biểu thức node input cũng có `tile(id, x, y)` và
`solidTile(id, x, y)`.

## Touch cho sprite

`OnTouchStart/OnTouchMove/OnTouchEnd` áp dụng cho **mọi node** bấm được (sprite,
shape, ship…), không chỉ text input. Để mặc định `target = Self`, node sẽ nhận
touch của bất kỳ node nào; nối target cụ thể nếu muốn lọc đúng node đó.

## Âm thanh

| Hàm | Kết quả |
|---|---|
| `api.playSound(idOrName, asset?, { volume, pitch, loop })` | Phát âm thanh trên node (mặc định lấy `asset/volume/pitch/loop` của node) |
| `api.stopSound(idOrName)` | Dừng tiếng của node |
| `api.setSoundVolume(idOrName, v)` | Đổi volume 0..1 |
| `api.setSoundPitch(idOrName, v)` | Đổi tốc độ/phitch (1 = bình thường) |
| `api.stopAllSounds()` | Dừng mọi tiếng |

Trong APK, âm thanh được phát bằng **Java MediaPlayer** qua cầu nối native
(`NanoNative.playSound/stopSound/setSoundVolume/setSoundRate/stopAllSounds`)
thay cho WebAudio; ngoài APK (trình duyệt/web build) engine tự dùng WebAudio.
Node editor có các node PlaySound/StopSound/StopAllSounds/SetVolume/SetPitch,
và node AudioStreamPlayer có nút **Browse sound…** để chọn file trong thư mục
assets của project (kèm Preview).

## Lưu ý

- Script chạy ở **tầng engine**, nên đúng cả với renderer Native và Phaser.
- Chạy đồng bộ mỗi frame: vòng lặp vô hạn sẽ treo game.
- Không dùng `import`/`export`, không có module; code là thân hàm.
- Hạn chế DOM trong script (game có thể chạy trong WebView nhưng không nên phụ thuộc).
- Script khác với node **Source** trong graph: Source là JS có cổng vào/ra, chạy
  như một node của graph; script là code gắn vào object và chạy mỗi frame.
