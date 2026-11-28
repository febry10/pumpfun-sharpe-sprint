// Clean Sharpe Scalper: a Sharpe-optimized paper bot for the agent.fun pump.fun replay.
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and the SDK shim is
// the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.
//
// The bot speaks the replay protocol: it reads the hello batch, then answers every batch
// with its orders for that slot. All decisions come from the batch stream itself.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
