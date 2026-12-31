# 计价规则

本文定义开发者每次 API 调用的扣费规则，所有模型、所有协议（openai / anthropic / gemini）通用，不按厂商区分。网关计费代码以本文为准。

本文只决定开发者付多少钱。商户的上游成本按上游厂商的真实账单计算，与本文无关。

## 1. 单位约定

| 项 | 单位 | 例 |
|---|---|---|
| 金额 | micros（微美元），`BIGINT`，1 USD = 1,000,000 | `150120` = $0.150120 |
| 单价 | micros / 100 万 tokens | `3000000` = $3.00 / 1M tokens |
| 倍数 | 基点 bps，`INTEGER`，10000 = 1.00x | `8500` = 0.85x，`20000` = 2.00x |

全程整数运算，禁止使用浮点数。

## 2. token 分类

`usage_logs` 中 5 类 token 互不重叠：

| 字段 | 含义 | 归属 |
|---|---|---|
| `prompt_tokens` | 未命中缓存的输入 | 输入侧 |
| `cache_read_tokens` | 命中缓存的输入 | 输入侧 |
| `cache_write_5m_tokens` | 写入 5 分钟缓存的输入 | 输入侧 |
| `cache_write_1h_tokens` | 写入 1 小时缓存的输入 | 输入侧 |
| `completion_tokens` | 输出 | 输出侧 |

**总输入** = `prompt_tokens + cache_read_tokens + cache_write_5m_tokens + cache_write_1h_tokens`

### 2.1 上游用量换算

网关把上游返回的 usage 换算成上表口径后再写入，各协议规则如下：

| 协议 | `prompt_tokens` | `cache_read_tokens` | `cache_write_5m_tokens` | `cache_write_1h_tokens` |
|---|---|---|---|---|
| OpenAI | `usage.prompt_tokens - usage.prompt_tokens_details.cached_tokens` | `usage.prompt_tokens_details.cached_tokens` | 0 | 0 |
| OpenAI Responses | `usage.input_tokens - usage.input_tokens_details.cached_tokens` | `usage.input_tokens_details.cached_tokens` | 0 | 0 |
| Gemini | `usageMetadata.promptTokenCount - usageMetadata.cachedContentTokenCount` | `usageMetadata.cachedContentTokenCount` | 0 | 0 |
| Anthropic | `usage.input_tokens` | `usage.cache_read_input_tokens` | 见下 | 见下 |

Anthropic 缓存写入：

- 存在 `usage.cache_creation` 时：5 分钟取 `ephemeral_5m_input_tokens`，1 小时取 `ephemeral_1h_input_tokens`，**不再**使用 `cache_creation_input_tokens`（它是两者之和，重复使用会重复计费）。
- 只有 `usage.cache_creation_input_tokens` 时：全部记入 `cache_write_5m_tokens`，`cache_write_1h_tokens` 记 0。

输出 `completion_tokens`：OpenAI 取 `usage.completion_tokens`（Responses 接口取 `usage.output_tokens`）；Anthropic 取 `usage.output_tokens`；Gemini 取 `candidatesTokenCount + thoughtsTokenCount`（思考内容按输出计费）。

上游缺失的字段一律按 0 处理。换算结果出现负数视为上游数据异常，按 0 记并告警。

## 3. 基准单价

| token 类别 | 基准单价字段（`base_models`） | 字段为空时 |
|---|---|---|
| `prompt_tokens` | `input_price_micros` | 不可能为空 |
| `cache_read_tokens` | `cache_read_price_micros` | 按 `input_price_micros` |
| `cache_write_5m_tokens` | `cache_write_5m_price_micros` | 按 `input_price_micros` |
| `cache_write_1h_tokens` | `cache_write_1h_price_micros` | 按 `input_price_micros` |
| `completion_tokens` | `output_price_micros` | 不可能为空 |

缓存单价为空时退回输入价，而不是按 0 计，避免上游返回了缓存用量而平台少收钱。

## 4. 倍数

实际单价 = 基准单价 × 长上下文倍数 × 分时倍数 × 商户倍率

三种倍数按 token 归属（输入侧 / 输出侧）取值；缓存读写都属于输入侧，与普通输入完全同规则。

| 倍数 | 输入侧 | 输出侧 | 未触发时 |
|---|---|---|---|
| 长上下文 | `base_models.long_context_input_multiplier_bps` | `base_models.long_context_output_multiplier_bps` | 10000 |
| 分时 | `base_model_time_prices.input_multiplier_bps` | `base_model_time_prices.output_multiplier_bps` | 10000 |
| 商户倍率 | `listings.multiplier_bps` | `listings.multiplier_bps` | — |

### 4.1 长上下文触发

`base_models.long_context_enabled = true` 且 **总输入** > `long_context_threshold` 时触发。触发后整次请求的全部 token（含缓存读写和输出）都按加价计费，`usage_logs.long_context` 记为 `true`。

### 4.2 分时命中

以网关收到请求的时间，在 `base_model_time_prices.timezone` 时区下判断是否落在某个启用时段内（`start_time` 含、`end_time` 不含，`end_time < start_time` 表示跨零点）。命中的时段 ID 记入 `usage_logs.time_price_id`，未命中记 `NULL`。

### 4.3 快照

商户倍率记入 `usage_logs.multiplier_bps`。商户或管理员之后修改价格、倍率、时段，不影响历史账单。

## 5. 金额计算

```
in_amount  = prompt_tokens         × 输入单价
           + cache_read_tokens     × 缓存读单价
           + cache_write_5m_tokens × 5 分钟缓存写单价
           + cache_write_1h_tokens × 1 小时缓存写单价
out_amount = completion_tokens     × 输出单价

numerator  = in_amount  × 长上下文_输入 × 分时_输入 × 商户倍率
           + out_amount × 长上下文_输出 × 分时_输出 × 商户倍率

cost_micros = round_half_up(numerator / 10^18)
```

10^18 = 10^6（单价按 100 万 tokens）× 10^4 × 10^4 × 10^4（三个 bps 倍数）。

要求：

- 中间值用 `i128`，`i64` 会溢出。
- **只在最后取整一次**，不要每类 token 单独取整，避免误差累积。
- 取整方式为四舍五入：`(numerator + 10^18 / 2) / 10^18`（numerator 非负）。

## 6. 分账

```
platform_fee_micros     = round_half_up(cost_micros × merchants.fee_bps / 10000)
merchant_earning_micros = cost_micros - platform_fee_micros
```

商户收益用减法得出，保证 `platform_fee_micros + merchant_earning_micros = cost_micros` 恒成立。

### 6.1 不计费与异常情况

| 情况 | 处理 |
|---|---|
| 上游请求失败，或流式响应中途断开 | 不计费，记录失败日志 |
| 上游成功但没有返回用量 | 不计费，日志标注「上游未返回用量」 |
| 客户端提前断开 | 网关继续读完上游响应，按实际用量计费 |

扣费、商户入账、调用日志和资金流水在同一个数据库事务里写入，以 `request_id` 保证只结算一次。

### 6.2 并发占用额度

- 转发前按「预估输入 Token + 最大输出 Token」乘以可选线路的最高倍率估算费用，在 Redis 里按用户和 API Key 占用，结算后释放；不改动钱包余额和流水。
- 用户没有其他进行中的请求时，余额大于 0 即放行，允许单个请求造成小额欠款。
- 已有进行中的请求时，余额减去已占用金额必须够付本次预估费用，否则返回 402。API Key 月度限额同理。
- 请求未指定最大输出时按 `GATEWAY_DEFAULT_OUTPUT_TOKENS` 估算；Redis 不可用时退回只检查余额大于 0。

### 6.3 生图模型

- `base_models.is_image` 标记生图模型，平台不配置基准价；每张用户价由商户填写，存 `listings.image_prices_micros`（1K / 2K / 4K / 8K，空表示不支持）。
- 费用 = 张数 × 商户每张价格。平台抽成与 Token 模型相同，按 `merchants.fee_bps` 从用户实付中扣除；商户倍率、分时倍数、长上下文倍数都不参与，`usage_logs.multiplier_bps` 固定为 10000。
- 按实际返回的尺寸计费，且不超过请求的尺寸；商户未定价的档位依次退回更小、更大的已定价档位。
- 预扣取可选线路中可能计费的最高档位价格 × 张数，余额必须够付，否则返回 402。未指定尺寸时按商户最贵的一档预扣。
- 降价立即生效；已有档位涨价写入 `pending_image_prices_micros`，10 分钟后生效。
- API Key 的倍率范围对生图模型不生效，用 `api_key_routing.max_image_price_micros` 限制每张最高价。

## 7. 计算示例

模型基准价：输入 3000000、输出 15000000、缓存读 300000、5 分钟缓存写 3750000、1 小时缓存写 6000000；长上下文阈值 200000，输入加价 20000（2x），输出加价 15000（1.5x）。

请求命中夜间时段（输入、输出均 8000 = 0.8x），商户倍率 9000（0.9x），商户抽成 500（5%）。

usage：`prompt_tokens` 1000，`cache_read_tokens` 200000，`cache_write_5m_tokens` 5000，`cache_write_1h_tokens` 0，`completion_tokens` 2000。

1. 总输入 = 1000 + 200000 + 5000 + 0 = 206000 > 200000，触发长上下文。
2. `in_amount` = 1000 × 3000000 + 200000 × 300000 + 5000 × 3750000 = 81,750,000,000
3. `out_amount` = 2000 × 15000000 = 30,000,000,000
4. `numerator` = 81,750,000,000 × 20000 × 8000 × 9000 + 30,000,000,000 × 15000 × 8000 × 9000 = 150,120,000,000,000,000,000,000
5. `cost_micros` = 150120（$0.150120）
6. `platform_fee_micros` = 150120 × 500 / 10000 = 7506
7. `merchant_earning_micros` = 150120 − 7506 = 142614

## 8. 后续可能的扩展

- 若某厂商的长上下文档位不对缓存单价加价，在 `base_models` 增加开关，届时修改第 4 节。
- 跨协议转换（如用 OpenAI 接口调用 Anthropic 渠道）尚未支持，届时补充用量换算规则。
