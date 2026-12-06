# 租房管家

自托管的轻量级长短租房源、水电抄表、月度账单、退房结算与日租预订管理系统（Node.js >= 20 + Express 5 + 原生前端，零重型构建依赖）。

## 本地运行

```bash
npm install
node guard.js
# 或直接双击 Windows 下的 启动.bat
```

默认监听 `http://127.0.0.1:3000`。首次启动未存在 `data/登录凭据.json` 时会生成随机管理员密码并打印到控制台，登录后可在「设置 → 安全设置」修改。

## 生产环境部署建议

### 1. 使用 PM2 守护进程

```bash
npm ci --omit=dev --ignore-scripts
pm2 start server.js --name rent-manager
pm2 save
```

### 2. 环境变量说明

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口（固定绑定 `127.0.0.1`，建议配合 Nginx 反代） |
| `DATA_DIR` | `./data` | 数据目录（包含 `数据.json`、加密备份、`audit.log.jsonl`、`error-logs.json` 等） |
| `BACKUP_KEY` | 空 | 每日自动滚动备份与附件加密密钥（≥12 位）；若不通过环境变量注入，也可在登录后按会话解锁到内存 |
| `SESSION_SECRET` | 自动生成 | 会话签名主密钥（默认自动持久化于 `data/.session_secret`，不打入备份） |
| `TRUSTED_PROXY_IPS` | 空 | 除 `127.0.0.1`/`::1` 外的可信反代 IP 白名单（逗号分隔） |
| `TRUST_CF_HEADER` | `0` | 仅当部署在 Cloudflare 后且反代可信时设为 `1`，用于采信 `CF-Connecting-IP` |
| `FORCE_SECURE_COOKIE` | `0` | 强制为登录 Cookie 添加 `Secure` 标记（通常随 `X-Forwarded-Proto: https` 自动识别） |
| `TURNSTILE_SITE_KEY` | 空 | Cloudflare Turnstile 站点密钥（优先级高于界面设置） |
| `TURNSTILE_SECRET_KEY` | 空 | Cloudflare Turnstile 服务端密钥（优先级高于界面设置，建议生产环境通过环境变量注入） |

### 3. Nginx 反向代理参考

生产环境开启 HTTPS 时，务必透传 `X-Forwarded-Proto`，以确保登录会话 Cookie 的 `Secure` 属性与反代链路正确匹配（应用层已内置 Gzip 压缩，也可在 Nginx 层开启额外静态缓存）：

```nginx
server {
    listen 443 ssl http2;
    server_name your-domain.com;

    client_max_body_size 100m; # 支持含附件完整备份导入与自定义背景上传

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## 自动化测试

项目内置 **104 项**端到端财务口径、状态机、独立整数分影子审计（S1~S8）、附件加密归档、AI 脱敏代理与安全回归测试（均在系统临时目录隔离运行，绝不触碰真实 `data/` 数据）：

```bash
npm test
# 或分别运行：
node test/finance.test.js
node test/审计回归专项.test.js
```
