# MjTech POS (offline)

A point of sale for bars and shops that works without the internet. A Windows computer is the **host** and holds the shop's records. Android phones are **tills** that connect to it over the same Wi-Fi.

```
Android till ─┐
Android till ─┼── shop Wi-Fi ── Windows host (records + backups)
Android till ─┘
```

## Get the apps

On GitHub: **Actions → Build local-network apps → Run workflow**. Download:

| Download | Contents |
|---|---|
| `MjTech-POS-windows-host` | Windows installer |
| `MjTech-POS-android-till` | Android APK |

## Set up a shop

1. Install on the Windows computer. Keep it on, with sleep turned off, and connected to the Wi-Fi.
2. Tap **Register your shop**, then add staff under **Settings → Team**.
3. Open **Host → Owner recovery code**. Write it down and keep it away from staff. It resets the owner password.
4. In the router or MiFi settings, turn off "AP isolation" and reserve the computer's IP address.
5. Install the APK on each phone. Open **Host → Address for phones** on the computer, type that address into the phone, then sign in.

The host uses port `4800`.

## Licensing

A new install has a **7-day free trial**. A paid licence has **3 extra days** after its end date before sales lock. Licences are checked offline and work only on the computer they were made for.

**Once, on the seller's computer** (already done if `desktop/licence-public.cjs` holds a key):

```bash
node tools/licence.cjs setup
```

**For each payment:**

1. On the host, open **Host → Licence and computer ID** and note the ID.
2. On the seller's computer, make a code:
   ```bash
   node tools/licence.cjs make COMPUTER-ID YYYY-MM-DD
   ```
3. Send the code to the client. On the host, they copy the whole code and choose **Host → Activate the copied licence code**.

> Back up `~/.mjtech-licence/private.pem` and never commit or share it. Without it you cannot make codes for installed copies.

## Printing

- **Windows:** install the thermal printer in Windows, then use **Print** (margins None, scale 100%).
- **Android:** pair the Bluetooth printer, then use **Print to Bluetooth printer**.

## Backups

The host saves a daily copy to `Documents\MjTech POS Backups` and keeps 30 days.

- Copy one to a flash disk regularly (**Host → Back up now**).
- To recover, use **Host → Restore a backup**. Anything entered after that backup is lost.
- Backups are not encrypted, so store them safely.

## Android release signing

Without a signing key the workflow builds a **debug APK, for testing only**. Each debug build has a new key, so updating means uninstalling first, which erases anything not yet synced to the host.

Create a key once:

```bash
keytool -genkey -v -keystore release.keystore -alias mjtech -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 release.keystore
```

Add these under **Settings → Secrets and variables → Actions**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Output of the `base64` command |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | `mjtech` |
| `ANDROID_KEY_PASSWORD` | Key password |

Keep the keystore and passwords backed up outside the project. **Never commit them.**

## Development

Needs Node.js 22.

```bash
npm ci
npm run desktop       # run the host app
npm run test:host     # host and licence tests
npm run windows       # Windows installer in release/ (build on Windows)
npm run android:lan   # prepare the Android project
```

| Folder | Contents |
|---|---|
| `src/` | Screens used by both apps |
| `desktop/` | Windows app, host server and licence check |
| `android/` | Android project |
| `tools/` | Seller's licence tool |

## Limits

- Records from the online version are not moved over.
- Wi-Fi traffic is not encrypted. Use a network for staff only, with a strong password.
- Each device runs its own shift and cash drawer.
