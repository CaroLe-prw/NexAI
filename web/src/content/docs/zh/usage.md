每次调用都会在[调用明细](/console/usage)里留下一条记录，可以逐笔核对。

## 能看到什么

- 请求 ID、时间、使用的密钥、来源 IP
- 模型、协议、承接商户和线路
- 五类 Token 的数量，或图片张数与尺寸
- 当时的单价、倍率和实付金额
- 状态码、首字延迟、总耗时和错误原因

明细中没有对话内容。

## 核对一笔费用

1. 按请求 ID、密钥、模型或时间找到这条记录。
2. 打开「详情」，查看每类 Token 的数量和单价。
3. 各类金额相加，再乘以详情里显示的倍数，应当等于实付金额。

最终金额只在最后四舍五入一次，精确到百万分之一美元，手工分项取整可能有极小的差异。

## 用请求 ID 定位问题

每个响应都带有 `x-request-id` 响应头，和明细里的请求 ID 一致。建议把它写进你的程序日志：

```python
resp = client.chat.completions.with_raw_response.create(
    model="YOUR_MODEL_ID",
    messages=[{"role": "user", "content": "你好"}],
)
print(resp.headers.get("x-request-id"))
completion = resp.parse()
```

联系客服时提供请求 ID 即可，不要发送完整的 API 密钥。

## 在 CC Switch 里看余额

打开 [API 密钥](/console/keys)，点密钥右侧的「更多 → 导入 CC Switch」，选择 Claude Code、Codex、agy 或 Gemini CLI，地址、密钥和余额查询会一起填好。导入 agy 需要 CC Switch 4.0.45 或更高版本。

已经手动添加过的，在 CC Switch 的供应商卡片上点「更多 → 配置用量查询」，启用后选 **Sub2API** 模板，其他留空即可。

密钥设了月度上限时，显示账户余额和本月剩余额度中较小的一个。不想让别人看到余额，可以在密钥设置里关闭「允许通过 API Key 查询余额」。

自己写程序查询时，调用：

```bash
curl {{BASE_URL}}/usage \
  -H "Authorization: Bearer sk-YOUR_API_KEY"
```

返回的 `remaining` 就是剩余可用金额，单位为美元。查询不收费。

## 导出

点击「导出 CSV」可以导出当前筛选条件下的记录，用于内部对账。记录较多时，请缩小时间范围分批导出。

## 用量和上游控制台对不上？

平台把不同协议的用量统一换算成五类互不重叠的 Token。例如 OpenAI 返回的输入 Token 包含缓存部分，而明细里的「未缓存输入」已经减去了缓存。把输入和各类缓存加起来，就是总输入。
