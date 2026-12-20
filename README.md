# NEXUS

NEXUS is a personal dashboard for web and Windows. Gaming Hub contains the existing Gear & Config Vault workspace. Its initial SQL schema was applied to the `gear-config-vault` Supabase project as migration `gear_vault_initial`.

## Personal workspace

Use **Personalizează** to reorder, widen or hide widgets. Add a task in the agenda and click its name to change the date, time or priority. Select a calendar day to plan ahead. Incomplete overdue tasks remain on the home page. Focus timers use an absolute deadline and survive a reload.

Tasks, notes and favorite links use local browser or WebView storage. Guests and signed-in users have separate workspaces. Use **Setări → Transfer între dispozitive** to download a plain JSON copy and import it on another device. The preview shows how many records are new. Existing IDs are skipped. Imports accept up to 4 MB. Keep copies private. Timers, Windows actions, file paths, credentials and gaming profiles are excluded. Only Gaming Hub uses Supabase data tables.

## Web

1. Install dependencies with `npm install`.
2. Copy `apps/web/.env.example` to `apps/web/.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the project URL and a Supabase publishable or legacy anon key. Never use a service-role or secret key in the frontend. Existing local setups using `VITE_SUPABASE_PUBLISHABLE_KEY` are still supported as a fallback; `VITE_SUPABASE_ANON_KEY` takes precedence if both are set.
3. Run `npm run dev`; run `npm run build` for a production build.
4. For Vercel, use the repository root as the project root and set the same two public frontend variables in the project settings. `vercel.json` sets the build, output directory and SPA rewrite. `netlify.toml` is retained as an alternative deployment configuration; neither platform is deployed by this repository change.

Vite embeds `VITE_*` values at build time. Set the URL and public key separately for every Vercel environment you use, including Preview and Production, without surrounding quotes. Apply changes through a new deployment; an existing deployment keeps its original build-time values. A missing or malformed configuration is shown in the app without displaying the value.

## Supabase and Google

1. The initial schema has been applied to project `gdyjoanyhrteroltkzai`. Review `supabase/schema.sql` and the destination schema before applying it to another project.
2. In Google Cloud, configure the OAuth consent screen and create a web OAuth client. Add the Supabase callback URL shown in the Google provider settings as an authorized redirect URI.
3. In Supabase Auth, enable Google and enter the Google client ID and secret. Under Authentication > URL Configuration > Redirect URLs, add `gearvault://auth/callback` for desktop and `http://localhost:1420/` for local web development. Add the actual production site's root URL separately. The Site URL remains the web application's URL. A desktop redirect not on the allowlist may fall back to that web Site URL.
4. Test each platform with a real account. Confirm RLS prevents a second user from reading or changing the first user's rows.

## Windows desktop

Install Rust, Tauri's platform prerequisites, and the Tauri CLI. Run the CLI from `apps/desktop`, where `src-tauri` lives. The desktop shell uses the web build and opens Google OAuth in the system browser. The Supabase PKCE callback uses the registered `gearvault://auth/callback` deep link. Test an installed application on each target OS; development deep-link registration differs by platform. See [Tauri deep linking](https://v2.tauri.app/plugin/deep-linking/).

From `apps/desktop` run `..\..\node_modules\.bin\tauri.cmd dev` when port 1420 is free. If the web dev server already runs on that port, use `..\..\node_modules\.bin\tauri.cmd dev --config tauri.reuse.json`. Build with `..\..\node_modules\.bin\tauri.cmd build --bundles nsis`. The executable is `src-tauri/target/release/nexus.exe`. The installer is under `src-tauri/target/release/bundle/nsis`. The original app identifier and custom protocol remain in use.

- **Control PC** reads CPU, physical memory, fixed disk usage, uptime and battery status where available. Volume and mute target the default multimedia endpoint. Media actions use Windows media keys. Other shortcuts open a fixed list of programs or settings. Select a power plan and press Activate to apply it.
- **Automatizări** combines up to five shortcuts, a timer, volume and an installed power plan. Check the summary before running. Revert can restore the previous default volume, timer and plan for the most recent reversible mode. Opened applications remain running.
- **Organizator fișiere** uses Downloads, Desktop or a folder selected in the native picker. Preview, select files and confirm. Custom rules use one line per target, for example `pdf, docx = Documente`. Scans inspect one level with up to 5,000 eligible files. Duplicate detection groups same-size files by SHA-256, reads up to 2 GiB and does not delete files. Hidden, temporary, system and linked files are excluded where detected.
- Moves skip occupied targets and files whose size, creation time or last write time changed. Undo stores up to ten batches in the current process and leaves empty directories in place. Closing NEXUS clears this history. The tray button hides the window without closing NEXUS.
- From the repository root run `npm run typecheck`, `npm test --workspace apps/web`, `npm run build` and `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`. File tests use isolated temporary folders.

Windows development requires the `gearvault` protocol association to point to the debug executable. The packaged installer must register the same scheme for the installed application. Restart the OAuth flow after changing redirect settings; the PKCE verifier must remain in the same desktop WebView that started the sign-in.

## Calculator and cache

The CS2 and Valorant defaults assume their standard yaw constants; custom yaw settings change the result. Fortnite and Roblox use an explicitly selected sensitivity scale and user-supplied yaw and scaling factors; results are estimates, not verified game presets. The stretch value compares native and custom aspect ratios; actual display scaling depends on the selected driver and scaling mode.

Profiles are cached in browser storage per user after a successful fetch or save. Saved profile snapshots and user-entered calibration are also stored locally per user, not synced to Supabase or other devices; clearing browser data removes them. Snapshots start when a profile is next saved on this device. Writes and restoration require a connection; offline editing and conflict resolution are not implemented. Signing out does not erase this device's cache. Local browser storage is not an access-control boundary against other users of the same browser profile.

## Share Codes

The local migration in `supabase/migrations` must be reviewed and applied before using this feature. Codes share a server-side snapshot of the last saved profile. The server enforces the 24-hour expiration and revocation both at preview and at cloning; each preview consumes one use when a use limit is configured. Cloning uses a one-time confirmation bound to the authenticated recipient. Attempt limits reduce guessing but do not replace platform-level abuse prevention. The countdown is an estimate based on the device clock; the server makes the final expiration decision.

Disabling cloning prevents the application's clone operation. It cannot prevent a recipient who can view a configuration from recording or recreating the displayed values manually. Share codes grant access to anyone who knows the code and is signed in; share them only with intended recipients.
