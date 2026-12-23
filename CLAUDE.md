# NexAI 项目规则

## Rust 模块组织
- 不使用 `mod.rs`，子模块用 `foo.rs` + `foo/` 目录的写法（如 `auth.rs` + `auth/login.rs`）。

## 接口返回格式
- 后端 api 所有接口统一返回 `{ "code": number, "message": string, "data": T | null }`，`code === 0` 为成功，其他均为错误。
- 后端用 `backend/api/src/response.rs` 的 `ApiResponse<T>` / `ApiError`，新错误在 `ApiError` 枚举里加变体并分配数字 code；HTTP 状态码保持语义（400/404/409/429/500）。
- 前端统一用 `web/src/lib/api.ts` 的 `request<T>()`，只根据 `code` 判断成败。

## 登录鉴权（控制台 / 后台 api）
- 登录会话存 Redis：`session:{sha256(token)}` 保存会话、`user_sessions:{user_id}` 集合，7 天滑动续期；Redis 中不存 token 明文。
- 新接口默认放进 `backend/api/src/main.rs` 的 `protected` 路由组（经过 `require_auth`），handler 用 `CurrentUser` 提取器拿当前用户；只有确实无需登录的接口才放 `public`。
- 前端 token 存 localStorage（`web/src/lib/auth-token.ts`），`request()` 自动带 `Authorization: Bearer`，收到 `40100` 自动清 token 并弹出登录。
- gateway 走 API Key 鉴权，不使用这套会话。

## 前端提示
- 操作的成功 / 失败提示用右上角通知 `useToast()`（`web/src/providers/toast-context.ts`）：`toast.success(内容, 标题)` / `toast.error(内容, 标题)` / `toast(内容)`。
- 不要用居中弹框（AlertDialog）做操作结果提示，居中弹框只用于需要用户确认的场景。
- 读取接口返回的数组 / 新增字段时，在 `web/src/lib/*.ts` 的请求函数里统一兜底（如 `?? []`），避免后端未重启、字段缺失时页面直接崩溃。

## 支付与可配置项
- 与具体网关 / 渠道相关的配置（如支付网关的异步回调地址、支付后跳转地址）作为该网关记录的字段，在后台表单里逐个配置，不要做成全局环境变量；环境变量只放进程级基础设施配置（数据库、Redis、加密主密钥等）。

## 商户与上架
- 平台解除下架（单个模型解除下架、解封商户连带恢复）后，listing 一律恢复为 `paused`（未上架），由商户手动重新上架，不要直接恢复为 `active`。

## 数据与假数据
- 非用户明确要求，不要在迁移里写入预置 / 演示数据（seed）；需要初始数据时给出 SQL 让用户自行执行。
- 已接入后端的页面只展示接口返回的真实数据，不要再混用 `admin-mock-context.ts` 里的假数据或给表单预置默认选项。

## Git 提交规范
- 提交信息格式：`<类型>(可选范围): 描述`，类型限 `feat|fix|update|refactor|perf|style|docs|test|chore|build|ci|revert`，如 `feat(web): 新增厂商搜索`。
- 克隆后执行一次 `git config core.hooksPath .githooks` 启用本地 hook：`commit-msg` 校验格式；`pre-commit` 在暂存区涉及 `backend/` 时跑 `cargo fmt --check` + `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings`，涉及 `web/` 时跑 lint（`oxlint --deny-warnings`，warning 也会拦截）。
- 提交前必须保证 clippy 零 warning；CI（`.github/workflows/ci.yml`）会再次校验提交信息、fmt、clippy、前端 lint 与 build。
- 提交信息末尾不要加 `Co-Authored-By` 等署名行。
- 项目处于初始阶段，直接提交到 `main`，不要另建功能分支。
