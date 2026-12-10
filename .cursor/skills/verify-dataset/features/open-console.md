# Open the console

Opening the console is how a person reaches the dataset UI. On a lab machine the server listens on every interface, and a browser on another address loads Collections.

## Sub-features

- `bind-all` starts the server with `HOST=0.0.0.0`.
- `doctor` reports that this pid owns the port.
- `reach-lan` loads Collections through a non-loopback IPv4 address on this machine.
- `nav` shows Progress, Collections, Codebook, and Proposals.

## How to get to it (user POV)

- Run `HOST=0.0.0.0 PORT=4317 node console/server.ts` from the repo root.
- Open the printed URL, or the machine's own address on that port.
- Use the top navigation.

## Driving it with verify-dataset

Preconditions:

- Port 4317 is free, or already owned by a server this launch started.
- Node on `PATH` is ≥ 23.6.

- **Launch.** Run `HOST=0.0.0.0 PORT=4317 node .cursor/skills/verify-dataset/bin/verify-dataset.mjs launch`. The log line is `Dataset console on http://localhost:4317 (listening 0.0.0.0:4317)`. The drive URL is `http://127.0.0.1:4317`.
- **Doctor.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs doctor`. It prints `doctor ok` and lists every job kind.
- **Reach.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs reach`. It prints `reach ok http://<non-loopback>:4317/collections`. `127.0.0.1` does not count.
- **Nav.** Run `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser start`, `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser goto --path /collections`, and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser wait --role status --text Live --timeout 20000`. The navigation `Sections` has links `Progress`, `Collections`, `Codebook`, and `Proposals`.
- **Proof.** Save `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser screenshot --path .cursor/skills/verify-dataset/evidence/open-console/collections.png` and `node .cursor/skills/verify-dataset/bin/verify-dataset.mjs browser snapshot --path .cursor/skills/verify-dataset/evidence/open-console/collections.aria.txt`. The screenshot shows `Design Patterns Dataset` and `Collections`. Copy the `reach ok` line into `evidence/open-console/reach.txt`.

## Gotchas

- The ready line says `localhost` in the URL and `0.0.0.0` in the listen address. A check for `http://0.0.0.0:4317` in the log does not match.
- Drive the browser at `127.0.0.1`. `reach` is the non-loopback check. Do not point the browser at the LAN address and call a dev-origin failure a product bug until `ALLOWED_DEV_ORIGINS` (read by `console/next.config.ts`) includes that host.
- `--name Live` does not match the header status. Use `--text Live`.
- A configured store does not change the Collections ready check. Progress may list remote batches. Paths are in the Storage section of `../SKILL.md`. Do not delete bucket objects.
