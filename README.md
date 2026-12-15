# BUSY Bar applications

The `busybar` CLI runs separate applications on a Flipper BUSY Bar:

- `busybar system` displays live CPU, memory, CPU temperature, and ping latency.
- `busybar weather` displays current conditions and short-range forecasts.

An experimental [on-device weather app](device-apps/README.md) runs directly on
official firmware 1.6.2 without a continuously running Mac process.

The system application keeps CPU, memory, CPU temperature, and ping latency
visible together in a stable four-cell overview. Each cell includes a compact
value, direction indicator, utilization meter, and recent peak marker. Samples
are smoothed, and warning colors use hysteresis so noisy values do not flicker
between states. CPU and memory update at the configured interval; temperature
and ping are sampled independently every five seconds.

Crossing a warning or critical threshold briefly displays a preloaded on-device
alert. Asset upload failure does not stop the monitor; it continues without
alerts. Every metric update sends a complete overview, so the monitor can
redraw itself after the physical mode selector temporarily gives the display to
another application. The monitor removes only its own display elements when it
exits. Elements also expire automatically if the process crashes, allowing the
Bar to return to its previous mode without a global display reset.

## Setup

Both applications read these environment variables:

- `BUSYBAR_SERIAL_NUMBER`: required; prevents drawing to the wrong device.
- `BUSYBAR_LAN_TOKEN`: password for the local Wi-Fi HTTP API.
- `BUSYBAR_HOME_IP`: optional reserved home address.
- `BUSYBAR_CLOUD_TOKEN`: optional BUSY Account API token.

Install dependencies:

```sh
uv sync
```

CPU temperature requires `macmon` on Apple Silicon:

```sh
brew install macmon
```

Ping targets `1.1.1.1` by default. Override it with `BUSYBAR_PING_TARGET`.

Weather defaults to Indianapolis, Indiana and Fahrenheit. Pass a city or postal
code, or set `BUSYBAR_WEATHER_LOCATION`, to change the location. Set
`BUSYBAR_WEATHER_UNITS` to `celsius` for metric temperatures. Weather data comes
from Open-Meteo without an account or API key and is cached under
`~/Library/Caches/busybar/` for temporary outages.

Preview the generated display payload without contacting the device:

```sh
uv run busybar system --dry-run
uv run busybar weather "Indianapolis, Indiana" --dry-run
```

Draw once:

```sh
uv run busybar system --once
uv run busybar weather --once
```

Run continuously with a two-second refresh interval:

```sh
uv run busybar system
uv run busybar weather "Indianapolis, Indiana"
```

Weather rotates through current conditions, a 12-hour temperature and
precipitation graph, and a three-day forecast. The BUSY Bar plays the vertical
page transitions locally at 24 FPS. Forecasts refresh every 15 minutes by
default; override that with `--refresh` and the page duration with `--dwell`.
Updated forecasts are uploaded to an inactive asset slot and activated at a
cycle boundary. Failed refreshes retain the cached forecast.

The connection order is mDNS discovery, USB at `10.0.4.20`, the configured
home LAN address, then BUSY Cloud. Every candidate must report the configured
serial number before the monitor writes to it. The monitor reconnects with
bounded backoff after a connection fails and checks every 30 seconds for a
better transport in the background, preferring USB over LAN and LAN over BUSY
Cloud. Pass `--verbose` to report those periodic health checks. Stop the monitor
with `Ctrl-C`.

## Standalone Stocks

[Stocks](device-apps/STOCKS.md) runs directly on BUSY Bar firmware 1.6.2.
The Mac CLI now provides System and Weather only. To migrate from the old
Stocks command, configure the device serial and local connection above,
stop any running copy of Stocks, and install it once from the repository root.

```sh
uv run scripts/install_device_stocks.py
```

Select **Stocks** in Apps on the bar. The app starts with a 31-symbol
watchlist. [Configure Stocks](device-apps/STOCKS.md#settings) to change the
list, aliases, timing, change format or chart animation without reinstalling.
Mac command-line options, environment overrides and cached quotes
do not transfer. See the [standalone roadmap](TODO.md#on-device-javascript-stocks).
