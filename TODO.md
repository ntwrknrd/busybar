# TODO

## On-Device JavaScript Weather

Firmware 1.2.3 introduced an experimental JavaScript runtime and storage-loaded
apps. The [weather prototype](device-apps/README.md) targets official 1.6.2;
custom firmware is no longer the first step for standalone apps.

- [x] Implement Carmel ZIP 46032 weather, high/low, caching, and retries.
- [x] Add weather icons, separate current/forecast views, and source timestamps.
- [x] Add host tests for refresh timing, invalid responses, and offline recovery.
- [x] Verify on-device launch, live fetch, rendering, exit, and relaunch.
- [ ] Complete an extended on-device refresh soak.
- [ ] Verify cached weather during a real Wi-Fi outage.
- [x] Add wind speed, relative humidity, and daily precipitation forecast pages.
- [ ] Evaluate WeatherKit using the existing Apple Developer membership: create a
      Services ID and WeatherKit key, compare current conditions and daily high/low
      for ZIP 46032 with Apple Weather, then consider a homelab relay for HTTPS and
      signed authentication. Keep the private key outside the repository and Bar;
      include Apple's required attribution. Open-Meteo remains the current source.
- [ ] Add further forecast pages after the standalone prototype is verified.

## On-Device JavaScript Stocks

- [x] Verify direct Yahoo HTTPS on official firmware 1.2.4.
- [x] Port the existing watchlist with price/change views and intraday charts.
- [x] Cache quotes and distinguish stale data, closed sessions, and daily fund NAVs.
- [x] Close the 1.2.4 reboot investigation after the 1.6.2 stability check.
- [x] Capture the reboot over USB and compare rendering, fetching, and serialized
  requests; see [investigation](plans/2026-09-28-stocks-reboot-investigation.md).
- [x] Restore the native chart reveal using bicycle1 on 1.6.2.
- [x] Verify animated Stocks over an hour on 1.6.2 without a device reboot.
- [x] Retire Mac Stocks. Keep the standalone installer, animation builder,
      diagnostic controls and shared Python tooling.

### Next releases

[Stocks](device-apps/STOCKS.md) runs entirely on the bar. Each phase below
can ship separately. Keep the current 31-symbol default and test with the
full watchlist on official firmware before releasing each change.

1. **Navigation.** Use the [firmware input example](https://github.com/busy-app/busybar-firmware/blob/1.6.2/applications_js/app.busy.js_example/scripts/main.js)
   for wheel selection, OK to pause or resume, and Back to exit. Coalesce
   rapid turns, keep the current chart visible while loading and resume
   rotation after 30 idle seconds unless explicitly paused.
2. **Quote recovery.** Skip unavailable symbols after bounded retries so one
   missing quote cannot stall rotation. Retry later, retain marked stale
   quotes, try the alternate Yahoo endpoint and reduce closed-market polling.
   Verify recovery during a real Wi-Fi outage.
3. **Settings.** Support editable symbols and aliases, rotation and refresh
   intervals, percent or point changes, and an animation toggle. Validate
   settings and preserve them across restarts.
4. **History and sessions.** Use Start to cycle through 1D, 5D, 1M and 1Y.
   Align the chart and change baseline for each range. Offer extended hours
   and distinguish pre-market, regular, after-hours, closed and delayed data.
   Check heap usage and repeat the animated stability test.
5. **Displays.** Keep the current chart as the default. Offer a price-focused
   layout and rear-screen pages for watchlist prices, breadth and top movers.
6. **Catalog.** Prepare icons, screenshots, setup and data-source disclosures.
   Verify a clean install and upgrade before submitting for catalog review.

## Deferred: Custom Firmware and On-Device Apps

The following is the historical native-C workstream for firmware 1.1.1.
Reassess the current firmware and JavaScript capabilities before resuming it.
For that historical baseline, start from the official
[`busybar-firmware`](https://github.com/busy-app/busybar-firmware) `1.1.1` tag,
which matched the firmware installed during the August investigation. Do not base the
first attempt on `dev`, unsigned presets, or the full wireless-firmware flashing
path.

- [ ] Clone firmware recursively at tag `1.1.1` and create a feature branch.
- [ ] Build the unchanged target-22 firmware with `./fbt TARGET_HW=22`.
- [ ] Reflash the unchanged image with `./fbt flash_usb` to prove the build,
      update, and rollback paths before modifying anything.
- [ ] Add a minimal C debug app under `applications/debug/`, register it in
      `debug_apps.provides`, and launch it through Developer Mode.
- [ ] Verify wheel and button input plus rendering on both displays.
- [ ] Inspect the generated update bundle before flashing the custom image.
- [ ] Promote a stable app to `applications/main/` and the Apps menu only after
      the debug-app prototype works.
- [ ] Optionally map the physical CUSTOM selector position directly to the app
      in `applications/services/desktop/desktop.c`.
- [ ] Design a narrow HTTP or WebSocket contract if an on-device app needs to
      exchange events or data with the macOS CLI.
- [ ] Reimplement any selected Python host-mode behavior in firmware C; host
      modes cannot run on-device unchanged.
- [ ] Document and test rollback to a clean `1.1.1` checkout.

Firmware 1.1.1 contains external-app build scaffolding, but its Apps menu and
loader use compiled-in application lists. Treat custom apps as firmware builds,
not runtime-installable packages on that version. Firmware 1.2.3 and later add a
separate experimental path for storage-loaded JavaScript apps.

Use only the normal signed `flash_usb` path for the first prototype. Avoid
`flash_usb_full`: it also updates the SiWG917 wireless firmware and needs Flipper
signing configuration. If a custom image no longer boots far enough to expose
the USB updater, recovery requires SWD access, partial disassembly, and the BSB
debug board.
