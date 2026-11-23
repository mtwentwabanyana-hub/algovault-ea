# Omega intelligence for both autotrader paths

## What will change
- Improve the shared, credit-free market analysis used by AutoTrader Pro and the trading-app robot so BUY/SELL selection adapts to trend, fast movement, and ranging conditions.
- Keep entry, protective stop, and target grounded in closed-candle evidence and the existing market-structure/volatility risk rules.
- Preserve broker-managed live exits: the app will not automatically close live trades. Paper-trade simulation and user-initiated closing remain separate.
- Add focused tests for adaptive signal selection and valid TP/SL direction/risk, then verify the preview and build.

## Technical approach
- Work within the existing pure strategy engine and shared Pro signal/TP-SL path; no paid AI calls, database changes, new trading modes per pair, or broker-order changes.
- Keep the existing risk ceiling, protective-stop guards, live authorization, and execution checks intact.