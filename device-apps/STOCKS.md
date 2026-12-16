# On-device stocks

`app.ntwrknrd.stocks` runs on official BUSY Bar firmware 1.6.2. It fetches Yahoo
Finance's unofficial chart endpoint directly over HTTPS; no Mac relay or API key
is required. A hardware probe verified HTTPS and JSON parsing before installation.

The default watchlist includes 31 symbols, including indices and mutual funds.
By default, automatic rotation shows each symbol for at least ten seconds.
The default layout places the ticker at upper left,
percentage or point change at bottom left, and a sparkline using all 16 rows
on the right. The app reveals the new chart from left to right at 24 fps
when the next quote is ready. Price and market status appear on the rear
display. Symbols without enough chart points show `NO CHART`,
or `DAILY NAV` for mutual funds. Prices use Yahoo's reported currency.
The rear screen shows quote timestamps in UTC.

## Controls

| Input | Behavior |
| --- | --- |
| Clockwise | Next symbol, wrapping from last to first |
| Counterclockwise | Previous symbol, wrapping from first to last |
| Click wheel | Cycle 1D, 5D, 1M and 1Y for the current ticker |
| Short Start/Stop | Pause or resume automatic rotation |
| Short Back | Return to the Stocks Start screen |

Fast turns select the final symbol. Automatic rotation resumes after 30 seconds
without a turn. An explicit pause lasts until Start/Stop is pressed again or the app
exits. Two white bars beside the ticker and `PAUSED` on the rear indicate a
pause. The wheel and quote updates still work. Resuming gives the current
symbol the full configured rotation interval.

## History and sessions

Click the wheel to change the range. The range stays selected across symbols
until you change it or restart Stocks. To compare several ranges on one stock,
press Start/Stop to pause rotation, then click the wheel. Press Start/Stop
again to resume. The range appears below the ticker.

| Range | Yahoo interval | Change measured from |
| --- | --- | --- |
| 1D (startup) | Five minutes | Previous regular close |
| 5D | One hour | First valid hourly close |
| 1M | One day | First valid daily close |
| 1Y | One week | First valid weekly close |

The first and last plotted prices match the point and percentage calculation.
Longer ranges end at the latest regular price. These are price changes,
without reinvested dividends.

On 1D, Stocks automatically uses Yahoo's pre-market or after-hours bars
when available. The chart follows that session from the most recent regular
close to the latest valid bar. Look for `PRE` or `AFT` below the ticker and
`PRE` or `AFTER` on the rear. Session times come from Yahoo for each symbol.
If there are no valid extended bars, Stocks uses regular prices. Mutual funds
keep the daily NAV label. Stocks only displays quotes and cannot place orders.

## Displays

Choose the two screens independently in Stocks settings. The default front
shows the chart. Price mode replaces the chart with large digits and the
currency code. Both layouts retain the ticker, range, session, pause bars
and change. A stale price turns yellow. Chart reveals only run in chart mode.

| Rear page | What it shows |
| --- | --- |
| Quote | Current symbol, price, change, status, UTC time and range baseline |
| Watchlist | Current symbol followed by up to three preceding entries in watchlist order |
| Breadth | Counts of gaining, losing, flat and excluded symbols |
| Movers | Largest positive and negative percentage changes, even in points mode |
| Rotate | All four pages in order, about five seconds each, even while paused |

The overview pages show the range and number of usable quotes out of the
whole watchlist. Two bars indicate a pause. The watchlist and movers use
display aliases. A dash pair means no eligible price or mover.

Counts and rankings cover your watchlist only. Each symbol uses the same
baseline as its own chart, including extended hours on 1D when available.
Quotes arrive at different times. Failed, stale, delayed and missing quotes
are excluded. The count builds as Stocks fetches each symbol after launch
or a range change. Pausing early can leave coverage incomplete. The app
keeps a small summary per symbol without requesting extra quotes or
retaining extra charts.

## Settings

Stocks 0.8.0 stores preferences on the bar using firmware 1.6.2 app settings.
Run these commands from the repository root with the same local connection
and device serial used for installation. With no arguments the helper reads
the current preferences. Updates preserve omitted fields.

```fish
uv run scripts/configure_device_stocks.py
uv run scripts/configure_device_stocks.py --watchlist 'AAPL,MSFT,^GSPC:SP500'
uv run scripts/configure_device_stocks.py --rotation 8 --refresh 3
uv run scripts/configure_device_stocks.py --front price --rear rotate
uv run scripts/configure_device_stocks.py --front chart --rear quote
uv run scripts/configure_device_stocks.py --change points --no-animation
uv run scripts/configure_device_stocks.py --change percent --animation
uv run scripts/configure_device_stocks.py --reset
```

| Option | Accepted values | Default |
| --- | --- | --- |
| `--watchlist` | 1-31 unique Yahoo symbols, up to 255 characters total | Original 31 symbols |
| `--rotation` | 5-120 seconds per symbol | 10 |
| `--refresh` | 1-60 minutes during active trading | 5 |
| `--front` | `chart` or `price` | `chart` |
| `--rear` | `quote`, `watchlist`, `breadth`, `movers` or `rotate` | `quote` |
| `--change` | `percent` or `points`, relative to the range baseline | `percent` |
| `--animation`, `--no-animation` | Enable or disable the chart reveal | Enabled |
| `--reset` | Restore all defaults, including the watchlist | |

Separate entries with commas. Append a colon and a short display name for
an alias, for example `BTC-USD:BTC`. Symbols may have up to 20 characters.
Labels are limited to six characters, so longer symbols need aliases.
The rear display, quote requests and cache use the actual symbol. The
helper checks syntax. Yahoo availability and chart coverage vary.

Stocks reads settings at startup and every ten seconds. It starts with the
first symbol. Live edits keep the current ticker if present and preserve
pause. If a settings read fails or validation fails, the rear display says
`CHECK SETTINGS`. Stocks keeps the last working configuration for that run
or uses the bundled defaults at startup. Correct the settings or use
`--reset`. The helper never needs to stay running.

## Quote recovery

Stocks requests one quote at a time. It tries Yahoo's query2 endpoint first,
then query1 once if the request, JSON decoding or quote validation fails.
Both endpoints must return the requested symbol and a valid quote. Both
belong to Yahoo and can fail together.

If both attempts fail, a valid cached chart stays in rotation in yellow
with `STALE` on the rear. Without a cached quote, automatic rotation skips
the symbol, including the first ticker at startup. If no quotes are available,
the app keeps retrying. A manual selection waits on the previous chart until
the quote arrives, the user turns again or the manual hold expires. Explicit
pause still prevents automatic rotation.

Each failed symbol becomes eligible for retry after one minute, then two,
four and finally eight minutes between attempts. Success resets the delay.
The five-second scheduler prioritizes selected, current and upcoming quotes.
It uses idle ticks to retry other failed symbols, oldest deadline first.
An uncached wheel selection can fetch as soon as the wheel settles.

Quotes become eligible for refresh after the configured interval during
active trading and twice that interval while closed. Known session boundaries
can trigger earlier refreshes. The app retains only the displayed and upcoming
or selected charts in memory. It stores the daily chart and the last successful
historical range separately per symbol. After a restart or range change, a
matching cached chart stays marked stale until refreshed.

`OPEN` and `CLOSED` refer to regular trading. During an active session a
quote older than 20 minutes shows `DELAYED`. An expired extended session
shows `STALE` until replaced.
Yahoo is an unofficial source and may throttle requests or change its schema.
The display loop is independent of quote refresh. When enabled, the native bicycle1 animation
plays once per symbol change when at least two chart points are available.
Completed frames are renewed every five seconds.
A 60-second frame lifetime tolerates short stalls without blanking the screen.
The JavaScript heap is 256 KiB and chart samples are capped at 72.

## Installation

With the normal device serial and local connection environment configured:

```sh
uv sync --locked
uv run scripts/install_device_stocks.py
```

Stop Stocks before upgrading. The installer checks serial and firmware, reads
back uploads and confirms registration. It upgrades bundled versions 0.3.5, 0.3.6,
0.4.0, 0.5.0, 0.6.0 and 0.7.0 and refuses to replace unknown files.
Select **Stocks** in Apps and start it.

The bundled reveal asset can be regenerated with
`uv run scripts/build_stock_reveal.py`. It masks only the chart region and ends
fully transparent; it contains no quote data.

## Verification

```sh
node --test tests/test_device_stocks.cjs
uv run python -m unittest discover -s tests
```

On December 15, 2026, Stocks 0.8.0 upgraded from 0.7.0 on firmware
1.6.2 with the default preferences intact. Price mode and rotating rear
pages survived an app restart. Rear frames changed during a pause.
With a five-second dwell, screen samples showed all 31 tickers and a
wrap to AAPL over 180 seconds without a reboot. Restoring chart, quote
and ten-second rotation left the app running. A second installer pass
wrote zero files.

On December 15, 2026, Stocks 0.7.0 on firmware 1.6.2 paused on AAPL
with Start/Stop and cycled through all four ranges using wheel clicks
via the input API. The 1D chart used live after-hours bars. Pre-market
coverage used test data. After resuming, the animated display showed
31 distinct tickers and wrapped to AAPL over 340 seconds without a reboot.
The cache held 22 after-hours quotes, eight other refreshed daily quotes
and a stale DBRG entry from September. The heap limit remained 256 KiB.
Tests checked the two-chart and 72-sample limits. Peak heap use was
unavailable.

On December 15, 2026, the isolated diagnostic app ran the Stocks 0.5.0
scheduler on firmware 1.6.2. With both requests blocked for AAPL and AMD
and the primary request blocked for AMZN, it displayed AMZN using query1,
then advanced to ANET. A second run used a copy of the Stocks cache and
rejected quote requests for 15 seconds. The paused AAPL chart stayed yellow
until the first retry refreshed it after about a minute. These tests injected
request failures while Wi-Fi remained connected.

Stocks 0.3.6 passed the one-hour stability check on firmware 1.6.2.
The chart reveal was verified on the device and uptime advanced by over
102 minutes without a reboot. Real network-outage testing remains open.

On September 28, 2026, direct Yahoo HTTPS was verified on the serial-checked Bar
running official 1.2.4. The installed script and manifest were read back exactly;
live price/chart pages rendered on both displays and all 31 symbols populated
the persistent cache, including indices and daily fund NAVs. The
separate weather installation remained byte-for-byte unchanged.
The app was stopped and relaunched with all 31 quotes retained, and cached
readings rendered with the stale marker while refreshing. The shipped installer
also verified the matching existing installation without replacing files.

On September 28, a 0.3.2 soak reproduced a spontaneous device reboot near the end
of loading the 31-symbol watchlist. The saved `/ext/intercom_failure_log.txt`
reported `Other side is not responding`, `Unrecoverable error encountered`,
`Intercom error received: 0x4`, and Wi-Fi deinitialization. Both processors logged
lost synchronization. This establishes an internal communication failure;
it does not establish whether app traffic, firmware, or hardware triggered it.
No JavaScript out-of-memory error appeared in the saved report. The reboot
remains unresolved; the graph/prefetch changes are not a claimed crash fix.

Firmware logs are available through `/api/log_dump` and storage. Version 0.3.3
introduced logging of its startup and underlying quote/display/cache error details. Preserve the
intercom failure report before another failure overwrites it. Post-reboot menu
screens are nonblank, so a nonblank-screen check alone cannot prove app health.

Version 0.3.3 limits parsed chart residency to the current and next pages and
fetches only those symbols. All saved quotes remain available on storage.
This reduces memory and network pressure; it is a mitigation, not a confirmed
fix for the internal communication failure.

A subsequent 0.3.3 check also found the device back at Start/Setup after a screen
request timeout. The two-chart limit therefore did not eliminate the reported
exit. The device was left at Start rather than repeatedly relaunched.

Version 0.3.5 disabled the reveal as a temporary mitigation. USB traces reproduced
supervisor intercom error `0x4` with both the production and serialized-request
builds. A no-animation control ran over nine minutes, rendered all 31 symbols,
and returned to refreshed AAPL/AMZN pages without rebooting. This is a bounded
hardware result, not proof of long-term stability. See the
[reboot investigation](../plans/2026-09-28-stocks-reboot-investigation.md)
for the control runs, related upstream issues, and further diagnostics.
