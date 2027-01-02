import { t, type MessageKey } from "./i18n"

type Rule = readonly [RegExp, MessageKey]

const MEMO_RULES: readonly Rule[] = [
  [/^模型调用 (.+)$/, "模型调用 {{value}}"],
  [/^在线充值到账（(.+)，交易号 (.+)）$/, "在线充值到账（{{value}}，交易号 {{value2}}）"],
  [/^充值订单退款 (\S+)：([\s\S]+)$/, "充值订单退款 {{value}}：{{value2}}"],
  [/^兑换码充值（尾号 (\S+)）$/, "兑换码充值（尾号 {{value}}）"],
  [/^邀请返利转入余额$/, "邀请返利转入余额"],
  [/^被邀请人的充值已退款，扣回已转入余额的返利$/, "被邀请人的充值已退款，扣回已转入余额的返利"],
  [/^提现申请冻结 (\S+)（(.+)）$/, "提现申请冻结 {{value}}（{{value2}}）"],
  [/^提现驳回解冻 (\S+)：([\s\S]+)$/, "提现驳回解冻 {{value}}：{{value2}}"],
  [/^提现已打款，核销冻结 (\S+)（流水号 (.+)）$/, "提现已打款，核销冻结 {{value}}（流水号 {{value2}}）"],
  [/^提现已打款，核销冻结 (\S+)$/, "提现已打款，核销冻结 {{value}}"],
]

const SUBSIDY_MEMO = /^平台检测补贴 · (探测|绘图|糖果题|指纹) · (.+) · (.+) · 输入 (\d+) \/ 输出 (\d+)$/

const IMPORT_REASON_RULES: readonly Rule[] = [
  [/^模型 ID 不合法$/, "模型 ID 不合法"],
  [/^本批次内 ID 重复$/, "本批次内 ID 重复"],
  [/^价格或参数不合法$/, "价格或参数不合法"],
  [/^模型 ID 已存在$/, "模型 ID 已存在"],
]

const CATALOG_ERROR_RULES: readonly Rule[] = [
  [/^另一个价格同步任务正在运行$/, "另一个价格同步任务正在运行"],
  [/^解析任务异常: ([\s\S]*)$/, "解析任务异常: {{value}}"],
  [
    /^价格数据仅解析出 (\d+) 个模型，低于阈值 (\d+)，已保留旧数据$/,
    "价格数据仅解析出 {{value}} 个模型，低于阈值 {{value2}}，已保留旧数据",
  ],
  [/^拉取价格数据失败: ([\s\S]*)$/, "拉取价格数据失败: {{value}}"],
  [/^价格数据体积超过上限$/, "价格数据体积超过上限"],
  [/^读取价格数据失败: ([\s\S]*)$/, "读取价格数据失败: {{value}}"],
  [/^价格数据不是合法 JSON: ([\s\S]*)$/, "价格数据不是合法 JSON: {{value}}"],
  [/^redis 连接失败: ([\s\S]*)$/, "redis 连接失败: {{value}}"],
  [/^获取同步锁失败: ([\s\S]*)$/, "获取同步锁失败: {{value}}"],
  [/^数据库操作失败: ([\s\S]*)$/, "数据库操作失败: {{value}}"],
]

const CALL_ERROR_RULES: readonly Rule[] = [
  [/^上游响应超时$/, "上游响应超时"],
  [/^渠道密钥解密失败$/, "渠道密钥解密失败"],
  [/^渠道接口地址无效$/, "渠道接口地址无效"],
  [/^请求体序列化失败$/, "请求体序列化失败"],
  [/^上游响应过大$/, "上游响应过大"],
  [/^上游返回内容不是合法的 JSON$/, "上游返回内容不是合法的 JSON"],
  [/^上游流式响应单条事件过大$/, "上游流式响应单条事件过大"],
  [/^上游流式响应为空$/, "上游流式响应为空"],
  [/^上游流式响应超时$/, "上游流式响应超时"],
  [/^上游流式响应中断$/, "上游流式响应中断"],
  [/^上游流式响应未正常结束$/, "上游流式响应未正常结束"],
  [/^上游未返回用量，本次未计费$/, "上游未返回用量，本次未计费"],
  [/^上游没有返回内容，本次未计费$/, "上游没有返回内容，本次未计费"],
  [/^上游未返回图片，本次未计费$/, "上游未返回图片，本次未计费"],
  [/^上游用量数值异常，本次未计费$/, "上游用量数值异常，本次未计费"],
  [/^客户端提前断开，已按上游实际用量结算$/, "客户端提前断开，已按上游实际用量结算"],
  [/^上游鉴权失败（HTTP (\d+)）$/, "上游鉴权失败（HTTP {{value}}）"],
  [/^上游返回 HTTP (\d+): ([\s\S]*)$/, "上游返回 HTTP {{value}}: {{value2}}"],
  [/^上游流式返回错误: ([\s\S]*)$/, "上游流式返回错误: {{value}}"],
  [/^连接上游失败: ([\s\S]*)$/, "连接上游失败: {{value}}"],
  [/^读取上游响应失败: ([\s\S]*)$/, "读取上游响应失败: {{value}}"],
  [/^(?:客户端已断开连接|The client closed the connection)$/, "客户端已断开连接"],
  [
    /^(?:可用线路均已达到每分钟请求上限|All available providers have reached their per-minute request limit)/,
    "可用线路均已达到每分钟请求上限",
  ],
  [/^模型 (\S+) 当前没有可用线路$/, "模型 {{value}} 当前没有可用线路"],
  [/^Model (\S+) has no available provider$/, "模型 {{value}} 当前没有可用线路"],
  [/^商户 (\S+) 当前没有可用的 (\S+) 线路$/, "商户 {{value}} 当前没有可用的 {{value2}} 线路"],
  [
    /^Provider (\S+) has no available channel for (\S+)$/,
    "商户 {{value}} 当前没有可用的 {{value2}} 线路",
  ],
  [/^模型 (\S+) 没有符合该 API Key 路由条件的线路/, "模型 {{value}} 没有符合该 API Key 路由条件的线路"],
  [
    /^No provider of model (\S+) matches the routing rules/,
    "模型 {{value}} 没有符合该 API Key 路由条件的线路",
  ],
  [/^模型 (\S+) 当前没有支持 (\S+) 协议的线路/, "模型 {{value}} 当前没有支持 {{value2}} 协议的线路"],
  [
    /^No provider of model (\S+) supports the (\S+) protocol/,
    "模型 {{value}} 当前没有支持 {{value2}} 协议的线路",
  ],
]

const CHECK_ERROR_RULES: readonly Rule[] = [
  [/^模型指纹计算失败，请稍后重新检测$/, "模型指纹计算失败，请稍后重新检测"],
  [/^模型指纹出题失败，请稍后重新检测$/, "模型指纹出题失败，请稍后重新检测"],
  [/^模型指纹检测未通过：回答不像由模型直接生成，请检查渠道是否改写了回答或调用了工具$/, "模型指纹检测未通过：回答不像由模型直接生成，请检查渠道是否改写了回答或调用了工具"],
  [/^渠道协议无效，请编辑渠道后重新检测$/, "渠道协议无效，请编辑渠道后重新检测"],
  [/^渠道密钥无法解密，请重新填写 API Key 后再检测$/, "渠道密钥无法解密，请重新填写 API Key 后再检测"],
  [/^渠道协议无效$/, "渠道协议无效"],
  [/^渠道密钥无法解密$/, "渠道密钥无法解密"],
  [/^无法连接上游$/, "无法连接上游"],
  [/^上游未正常响应$/, "上游未正常响应"],
  [/^接口地址无效$/, "接口地址无效"],
  [/^接口地址缺少主机名$/, "接口地址缺少主机名"],
  [/^接口地址指向内网或本机$/, "接口地址指向内网或本机"],
  [/^接口地址解析到内网或本机地址$/, "接口地址解析到内网或本机地址"],
  [/^域名没有可用的解析记录$/, "域名没有可用的解析记录"],
  [/^无法拼接探测地址$/, "无法拼接探测地址"],
  [/^流式响应单条事件过大$/, "流式响应单条事件过大"],
  [/^流式响应未正常结束$/, "流式响应未正常结束"],
  [/^请求上游超时$/, "请求上游超时"],
  [/^上游返回 error 事件$/, "上游返回 error 事件"],
  [/^连续 (\d+) 轮监测上游都不支持该模型，已自动下架。([\s\S]*)$/, "连续 {{value}} 轮监测上游都不支持该模型，已自动下架。{{value2}}"],
  [/^模型指纹不符：所选标准模型为 (.+)，实际检测为 (.+)（置信度 (\d+)%）$/, "模型指纹不符：所选标准模型为 {{value}}，实际检测为 {{value2}}（置信度 {{value3}}%）"],
  [/^无法确认模型指纹：所选标准模型为 (.+)，检测结果最接近 (.+)（置信度仅 (\d+)%），可重新检测$/, "无法确认模型指纹：所选标准模型为 {{value}}，检测结果最接近 {{value2}}（置信度仅 {{value3}}%），可重新检测"],
  [/^模型指纹检测超过 (\d+) 秒未完成，请稍后重新检测$/, "模型指纹检测超过 {{value}} 秒未完成，请稍后重新检测"],
  [/^模型指纹检测第 (\d+) 题超过 (\d+) 秒未完成，请稍后重新检测$/, "模型指纹检测第 {{value}} 题超过 {{value2}} 秒未完成，请稍后重新检测"],
  [/^上游拒绝验真检测：([\s\S]*)$/, "上游拒绝验真检测：{{value}}"],
  [/^模型指纹检测请求失败：([\s\S]*)$/, "模型指纹检测请求失败：{{value}}"],
  [/^模型指纹检测未完成：3 次回答中只有 (\d+) 次有效，请稍后重新检测$/, "模型指纹检测未完成：3 次回答中只有 {{value}} 次有效，请稍后重新检测"],
  [/^域名解析失败: ([\s\S]*)$/, "域名解析失败: {{value}}"],
  [/^创建 HTTP 客户端失败: ([\s\S]*)$/, "创建 HTTP 客户端失败: {{value}}"],
  [/^探测超过 (\d+) 秒未完成$/, "探测超过 {{value}} 秒未完成"],
  [/^读取流式响应失败: ([\s\S]*)$/, "读取流式响应失败: {{value}}"],
  [/^上游流式返回错误: ([\s\S]*)$/, "上游流式返回错误: {{value}}"],
  [/^连接上游失败: ([\s\S]*)$/, "连接上游失败: {{value}}"],
  [/^请求上游失败: ([\s\S]*)$/, "请求上游失败: {{value}}"],
  [/^上游返回 HTTP (\d+): ([\s\S]*)$/, "上游返回 HTTP {{value}}: {{value2}}"],
]

const BAN_REASON_RULES: readonly Rule[] = [[/^商户被封禁：([\s\S]*)$/, "商户被封禁：{{value}}"]]

function translate(text: string, rules: readonly Rule[], nested = false): string {
  for (const [pattern, key] of rules) {
    const match = pattern.exec(text)
    if (!match) continue
    const [value, value2, value3] = match
      .slice(1)
      .map((part) => (nested ? translate(part, rules, true) : part))
    return t(key, { value, value2, value3 })
  }
  return text
}

export function localizeMemo(memo: string): string {
  const subsidy = SUBSIDY_MEMO.exec(memo)
  if (subsidy) {
    const [, kind, channel, model, input, output] = subsidy
    return t("平台检测补贴 · {{kind}} · {{channel}} · {{model}} · 输入 {{input}} / 输出 {{output}}", {
      kind: t(kind as "探测" | "绘图" | "糖果题" | "指纹"),
      channel,
      model,
      input,
      output,
    })
  }
  return translate(memo, MEMO_RULES)
}

export function localizeCallError(message: string): string {
  return translate(message, CALL_ERROR_RULES)
}

export function localizeCheckError(message: string): string {
  return translate(message, CHECK_ERROR_RULES, true)
}

export function localizeBanReason(reason: string): string {
  return translate(reason, BAN_REASON_RULES)
}

export function localizeImportReason(reason: string): string {
  return translate(reason, IMPORT_REASON_RULES)
}

export function localizeCatalogError(message: string): string {
  return translate(message, CATALOG_ERROR_RULES)
}
