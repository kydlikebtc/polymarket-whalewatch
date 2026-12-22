# API 示例 / API examples

三段示例，TypeScript（Node 22 自带的 `fetch`，不装依赖）和 Python（只用标准库）各一份：

| 文件                                                    | 做什么                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| `typescript/signals.ts` · `python/signals.py`           | 拉最近 24 小时的信号（`GET /api/signals`），打印大单和共识           |
| `typescript/wallet-intel.ts` · `python/wallet_intel.py` | 按地址批量查钱包情报（`POST /api/wallets/intel`，Pro 及以上）        |
| `typescript/index.ts` · `python/index.py`               | 拉每日指数「聪明钱买入占比」最近 30 天（`GET /api/data/index/{id}`） |

环境变量：`WHALEWATCH_URL`（站点地址，结尾不带 `/`）和 `WHALEWATCH_KEY`（你的 API key）。

```sh
WHALEWATCH_URL=https://example.com WHALEWATCH_KEY=... node --experimental-strip-types typescript/signals.ts
WHALEWATCH_URL=https://example.com WHALEWATCH_KEY=... python3 python/signals.py
```

接口的完整说明在 `docs/api-access.md`（站内 `/api-docs`）。被限速时接口回 `429`，正文里的 `retryAfterSec`
和响应头 `Retry-After` 是要等的秒数；示例都按它等一次再试。

## License

The examples in this folder are MIT ([LICENSE](LICENSE)): copy them into your own code, commercial or not.
The rest of the repository is AGPL-3.0.
