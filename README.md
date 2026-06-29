# 2D DayZ 多人在线版

把单机版升级成了真正的 **WebSocket 多人在线**游戏：服务器权威、防作弊、PvP + PvE 双模式。

## 🎮 玩法
- **WASD** 移动 · **鼠标**瞄准 · **左键**射击 · **R** 换弹 · **Shift** 奔跑
- **C** 蹲 · **Z** 趴 · **X** 站 · **E** 搜刮/拾取 · **1-5** 切枪 · **V** 近战 · **F** 自动医疗
- **H** 背包 · **T** 对准玩家标记/取消友军(友军免伤) · **Enter** 聊天
- **PvP 默认开启**，所有玩家可互相伤害；按 **T** 对准某人组队后，**双方互相标记才算友军**，友军之间免伤（PvE 合作）

## 🚀 三种运行方式

### 方式 1：本地玩（最快，自己多开浏览器标签页测试）
```bash
npm install
npm start
```
然后浏览器打开 **http://localhost:8080/**，开多个标签页用不同名字就能看到多人同步。

### 方式 2：局域网联机（和朋友同 WiFi）
```bash
npm install
npm start
```
查看你的本机 IP（Mac：`ifconfig | grep inet`，一般类似 `192.168.x.x`），
朋友浏览器打开 `http://你的IP:8080/`，服务器地址留空即可。

### 方式 3：公网部署（让全世界加入）

#### Render（免费档，推荐）
1. 把整个 `dayz2d` 文件夹推到 GitHub
2. 登录 https://render.com → New → **Web Service** → 连接你的 GitHub 仓库
3. 配置：
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Environment**: `Node`
4. 部署完成后会给你一个公网地址如 `https://你的应用.onrender.com`
5. 朋友打开该地址即可（WebSocket 自动走同一域名，无需额外填服务器地址）

#### Fly.io
```bash
fly launch          # 按提示创建应用
fly deploy          # 部署
```

#### 任意 VPS（Docker）
```bash
docker build -t dayz2d .
docker run -p 8080:8080 dayz2d
```

## 📁 文件说明
| 文件 | 作用 |
|------|------|
| `server.js` | 权威服务器：WebSocket + 丧尸/伤害/世界模拟（防作弊） |
| `mp.html` | 多人版客户端页面 |
| `mp.js` | 多人版客户端逻辑：输入上报 + 状态插值渲染 |
| `index.html` + `game.js` | **原单机版**（保留，仍可单独玩） |
| `Dockerfile` | 容器化部署 |

## ⚙️ 技术架构
- **权威服务器**：所有伤害结算、丧尸 AI、子弹碰撞都在服务器跑，客户端只上报输入 → 防作弊
- **客户端预测**：本地移动即时响应（不等网络），服务器位置回来后平滑修正，避免"漂移"
- **远程玩家插值**：10Hz 收到位置后线性插值，看起来流畅
- **20Hz tick + 10Hz 快照**：平衡流畅度与流量

## ⚠️ 性能说明
- 免费云服务器（Render free / Fly free）会有冷启动延迟（闲置后首次访问等 ~30 秒）
- 实时射击手感略逊单机（网络延迟不可避免），丧尸是服务器统一管理的，保证所有人看到一致
- 建议同区域玩家一起玩，跨洲延迟会明显
