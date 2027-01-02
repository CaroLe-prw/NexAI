## Connect a channel

1. Open [Channels & pricing](/console/merchant/channels) and add a channel.
2. Choose a channel type and protocol, then enter the base URL and upstream API key.
3. Choose "Fetch models". Models are matched automatically.
4. Turn on the models you want to list, set prices and save.

The base URL must be a public `https://` address. If you leave out the version, it's added for you: `/v1` for the OpenAI and Anthropic protocols, `/v1beta` for Gemini. OpenAI-protocol addresses that include another path are left as they are. Your upstream key is stored encrypted and is never shown in full again.

## Set prices

| Kind | How it's priced |
|---|---|
| Text models | One multiplier for the whole channel, from 0.001x to 5.00x |
| Image models | A price per image for 1K, 2K, 4K and 8K. Fill in at least one |

You enter what users pay. The platform fee comes out of that, and the form shows your expected earnings.

Image models can only be listed on a channel type in the Image group, and other models can't be added to that group.

## Change prices

- **Decreases** apply as soon as you save.
- **Increases** are announced in Models and apply after 10 minutes. You can cancel while waiting, but you can't raise the price again.

## Checks before listing

Text models are tested automatically and start receiving requests once they pass. If a test fails, check the upstream key, model name and balance, then test again. Image models go live as soon as you save, and their status comes from real requests.

The check also compares the model's fingerprint to confirm the upstream serves the selected model. If the upstream returns a different version, turn off "Fingerprint check" for that model when editing the channel. Models will show that it's off.

## Keep channels healthy

- The platform regularly tests text models on sale. If the success rate drops too low, the channel is disabled automatically. Turn it back on yourself after fixing the problem.
- If your upstream limits request rates, set an RPM limit on the channel or model. Requests above it go to other channels.
- Models shows your success rate, latency and cache hit rate. These also affect whether smart routing chooses you.

## DeepSeek search and fetch

Once a DeepSeek model is selected on an OpenAI-protocol channel, you can turn on "DeepSeek search and fetch endpoints" to handle [standalone search and fetch requests](/docs/web-search). They are charged per use times your channel multiplier. Saving sends one search to the upstream, and the option stays off if the upstream doesn't support it.

## Time-of-day and long-context prices

Some models have time-of-day prices. You can follow the platform's schedule, or charge the off-peak or peak price all day. OpenAI-protocol channels with long-context pricing can choose whether to charge users extra. If you turn it off, you cover any extra upstream cost.
