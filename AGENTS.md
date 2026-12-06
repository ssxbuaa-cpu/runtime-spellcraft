<!-- lang:en -->
# Repository workflow

- Maintain this single Git repository in place. Do not copy the project, create version-suffixed source/environment directories, or create parallel worktrees for version development. Use commits and branches in the existing checkout.
- Keep one current implementation and one authoritative file for each responsibility. Update existing modules; remove obsolete compatibility code and superseded documents. Do not retain backup copies or byte-identical first-party files.
- The only accepted program format is v4 with native Quarks source/config JavaScript. Do not restore the removed M1 entity/action/collection/binding interfaces. Recording format version 3 is a separate schema.
- Start public history from the cleaned current implementation. Do not restore pre-publication development history, old experiment artifacts or backup archives. Current tests use native v4 programs and only the observations needed for verification; clearly distinguish handwritten fixtures from unmodified model responses.
- Store generated experiment and benchmark outputs under ignored `.local/`. Promote a needed result to one canonical fixture or concise document, not a second implementation or a series of before/after workspace snapshots.
- Dependencies, Git objects and generated build output are managed artifacts, not first-party version copies. Do not edit or deduplicate their internals manually.
- Do not impose client-side total token budgets, generation/verification deadlines, retry/repair caps, or text/source length quotas. For DeepSeek, request its verified maximum server-side single-response allowance (393216 tokens), keeping thinking effort independently configured; this is not a client task budget. Preserve explicit user cancellation and report upstream truncation accurately.
- Verify changes with `npm test`, `npm run build`, and `npm run check:repository`. Commit authorized completed changes; do not push unless requested. Preserve secrets in ignored server environment files.

- Browser verification must be reproducible from this checkout: use the repository-managed Playwright headless browser and temporary contexts, with browser binaries/reports under ignored `.local/`. Do not depend on personal browser profiles, desktop UI, or logged-in sessions.

- Maintain Chinese and English documentation in the same file. UI language must not rewrite user text, generated source, protocol keys or raw evidence. New user-facing copy needs both translations.

<!-- lang:zh-CN -->
# 仓库工作流程

- 在当前检出中维护这一个 Git 仓库。不要复制项目、建立带版本后缀的源码／环境目录或为版本开发创建并行 worktree；使用现有仓库的提交和分支。
- 每项职责只保留一个当前实现和一个权威文件。更新已有模块，删除过时兼容代码与已被替代的文档；不要留下备份或字节相同的第一方文件。
- 唯一接受的程序格式是 v4，使用原生 Quarks JavaScript source/config。不要恢复已移除的 M1 实体／动作／集合／绑定接口；录制格式 v3 是独立 schema。
- 公开历史从清理后的当前实现开始，不恢复公开前的开发历史、旧实验产物或备份归档。当前测试采用原生 v4 程序和验证所需的观察；明确区分手写夹具与未修改的模型原始响应。
- 生成的实验和基准输出放在忽略的 `.local/`。确需保留的结果整理为一个权威夹具或简明文档，不保留第二套实现或连续的前后快照。
- 依赖、Git 对象和生成的构建输出属于受管理产物，不是第一方版本副本。不要手动修改或去重其内部内容。
- 不设置客户端总 token 预算、生成／验证期限、重试／修复次数限制或文本／源码长度配额。DeepSeek 请求已验证的服务端单次响应最大额度 393216 tokens；思考强度独立配置，这不是客户端任务预算。保留明确的用户取消并如实报告上游截断。
- 使用 `npm test`、`npm run build`、`npm run check:repository` 验证改动。提交已授权且完成的改动；未经要求不推送。密钥保留在忽略的服务端环境文件中。
- 浏览器验证必须能从本检出复现：使用仓库管理的 Playwright 无头浏览器和临时上下文，浏览器二进制与报告放在忽略的 `.local/`。不依赖个人浏览器配置、桌面界面或登录会话。
- 同一文档文件内维护中文和英文。界面切换不能改写用户文字、生成源码、协议字段或原始证据。新增面向用户的文案须提供两种翻译。
