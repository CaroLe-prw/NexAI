从注册到收到第一条回复，只需要三步。

## 1. 充值

登录控制台，打开[钱包与充值](/console/wallet)，选择支付币种、金额和支付方式。到账金额和手续费会在下单前显示。

## 2. 创建 API 密钥

打开 [API 密钥](/console/keys)，点击「创建 API Key」。第一次使用建议：

- 路由选「智能路由」，预设选「平台推荐」；
- 打开「自动兜底」，减少没有可用线路的情况；
- 设置一个月度消费上限，避免测试时超支。

> 密钥等同于你的余额，不要写进前端代码、公开仓库或截图。泄露后请立即吊销并新建。

## 3. 发出第一个请求

先到[模型广场](/market)找一个支持 OpenAI 协议的模型，复制它的模型 ID，替换下面的 `YOUR_MODEL_ID`，再把 `sk-YOUR_API_KEY` 换成你的密钥。

```bash
curl {{BASE_URL}}/chat/completions \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "YOUR_MODEL_ID",
    "messages": [{"role": "user", "content": "你好"}]
  }'
```

返回内容里的 `choices[0].message.content` 就是模型的回复。

## 确认扣费

打开[调用明细](/console/usage)，能看到这次请求的模型、承接商户、Token 用量和实付金额。

## 没有成功？

先看返回的 HTTP 状态码和错误信息，再对照[错误码对照](/docs/errors)。最常见的原因有三个：模型 ID 填错、余额为 0，以及模型不支持所用的协议。
