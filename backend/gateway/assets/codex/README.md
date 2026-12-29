本目录内容来自 [openai/codex](https://github.com/openai/codex) `rust-v0.180.0`，遵循 Apache-2.0 许可（见 `LICENSE`、`NOTICE`）。

- `models.json`：Codex 内置模型目录，仅保留在选择列表中展示的模型，由 `codex debug models` 导出。
- `prompt.md`：通用系统提示词，用于目录中没有的模型。

更新时同步修改 `src/codex.rs` 中的 `CATALOG_VERSION`。
