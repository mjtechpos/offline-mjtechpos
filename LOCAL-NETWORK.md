# Local network version (no internet)

A Windows computer is the host. It holds the shop's records. Android phones are tills on the same MiFi.

## Get the two apps
Push this branch (`windows-host`) to GitHub. Actions > "Build local-network apps" produces the Windows installer and the APK.
On your own PC: `npm ci`, then `npm run windows` (installer in `release/`).

## Set up a shop
1. Install on the Windows computer. Keep it on, with sleep turned off, and connected to the MiFi.
2. Tap **Register your shop**. Then add staff under **Settings > Team**.
3. Menu **Host > Owner recovery code**: write it down and keep it private.
4. Menu **Host > Address for phones**: type that address into each phone's app, then sign in.
5. In the MiFi settings turn off "AP isolation" and reserve the computer's IP address.

## Printing
- Windows: install the thermal printer in Windows, then use **Print** (margins None, scale 100%).
- Android: pair the Bluetooth printer and use **Print to Bluetooth printer**.

## Backups
The host writes a daily copy to `Documents\MjTech POS Backups` (30 days). Copy one to a flash disk regularly
(**Host > Back up now**). Backups are not encrypted.

## Limits
- Records from the online (Supabase) version are not moved over yet.
- Traffic on the Wi-Fi is not encrypted: keep the MiFi for staff only, with a strong password.
- Each device runs its own shift and cash drawer, as before.
- There is no subscription block.
