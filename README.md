# dynastio-mods-free

Official catalog and zero-dependency Node.js 24 ESM manager (`modctl`) for **free** Dynast.io server Rhai mods.

## Included Free Mods

| ID | Name | Version | Category | Min Server | Description |
| --- | --- | --- | --- | --- | --- |
| `welcome-banner` | Welcome Banner | `1.0.0` | `community` | `1.4.0` | Displays a customizable welcome message on player join. |
| `auto-tips` | Auto Tips | `1.0.0` | `gameplay` | `1.4.0` | Broadcasts periodic helpful survival tips to all players. |
| `anti-spam` | Anti-Spam | `1.0.0` | `moderation` | `1.4.1` | Basic chat rate-limiter that temporarily mutes chat flooders. |
| `day-night-info` | Day/Night Info | `1.0.0` | `world` | `1.4.0` | Announces dawn, day, dusk, and night transitions in chat. |

## CLI Usage (`modctl`)

```bash
# List available mods (and installed status in a target directory)
node bin/modctl.mjs list --target ./server/mods [--json]

# Install a mod with server version compatibility check & SHA-256 verification
node bin/modctl.mjs install welcome-banner --target ./server/mods --server-version 1.4.2 [--json]

# Update an installed mod cleanly with checksum verification
node bin/modctl.mjs update welcome-banner --target ./server/mods [--json]

# Remove an installed mod and update .installed-mods.json
node bin/modctl.mjs remove welcome-banner --target ./server/mods [--json]

# Verify SHA-256 integrity of catalog files and installed mods
node bin/modctl.mjs verify [--target ./server/mods] [--json]
```

## Integrity & State

- Every mod entry in `catalog.json` includes its exact SHA-256 checksum.
- `modctl install` and `modctl update` verify checksums **before** copying files into `--target`.
- Installed state is tracked in `<target>/.installed-mods.json`.
- Dependencies are resolved recursively in topological order with circular dependency protection.

## Development

```bash
npm run lint
npm test
```
