# Reactor Logic · Foam Run

[Play Reactor Logic](https://reactor.codeplant.co.za/) · [Screenshots](docs/screenshots/) · [Copilot setup](docs/copilot.md)

Program a robot to seal every hotspot in a maze and reach the extraction gate. The game teaches sequencing, conditionals, loops and procedures through a fictional emergency at the Kuroshio research facility. The robots, foam, scoring and finale are invented for the game.

## First mission

1. Choose **Begin briefing**, then **Deploy Kumo**. Open the mission tray for instructions.
2. Add **Move Forward** and choose **Step** to see one action. Three forward moves from the starting tile put Kumo on the first hotspot. Deploy foam there.
3. Use **Reset robot** to replay your program from the starting tile. **Try example from start** opens an editable example on a fresh board. **Restore my draft** returns to your saved program. Edits made in the example stay in the temporary workspace.
4. Seal every hotspot, then move onto extraction. A locked gate reads as blocked. The HUD shows actions, foam, unsealed hotspots and remaining ticks. If an attempt fails, the HUD explains why.

### Editor and CLI

Click a block to append it, select an insertion slot, or drag blocks between nested branches. Use the Code tab to inspect Python-like pseudocode. Repeat counts are integers from 0 to 99. Tile memory supports two marks per tile. Conditions, counters and procedures can be combined with movement and foam commands.

In the **CLI** tab, try `loop forward 3; foam` from the level 1 start. **Pause**, **Step** and **Run** also work with a command batch. Starting a CLI batch during a paused visual program resets the visual program's instruction pointer. Reset the robot before switching modes if you want a fresh attempt.

If 3D rendering fails, the game keeps the editor and an expanded 2D map available. **Retry 3D** restores the scene when possible. Music loads on demand and can be retried separately.

### Robots, ticks and scoring

Planning, reading, pausing and program logic cost no ticks. Turns and foam deployments cost one tick each. A successful seal restores three ticks up to the mission limit. Generated mazes use a seeded layout and a budget based on the selected robot's least-cost route.

| Robot | Move cost | Specialization |
| --- | ---: | --- |
| Kumo Scout | 1 | 10 extra ticks and a 1.05× score multiplier |
| Tancho Carrier | 2 | Two extra foam charges and stronger seals |
| Sora Mapper | 1 | Live sensor hints and a 0.95× score multiplier |

Extraction earns one star. Earn one more for each goal met. Finish within the action target, stay within the block target, retain at least 20% of the tick budget and waste no foam. CLI scoring counts the expanded commands you actually execute. The numerical score also includes radiation reduction and the robot multiplier.

### Campaign and finale

Levels 1–3 teach sequencing, loops, sensors and procedures. Later levels use generated mazes. The **Tools** tab lets you replay a seed, start another level or skip training.

Each hotspot awards one historical record per level and seed, including across retries and robot changes. Collect 25 records and finish extraction to unlock the Surge Drone finale. Use the arrow keys and Space or the on-screen directional and foam controls. **Return to maze** exits the arena. Re-enter from **Mission tray → Tools → Enter finale**. A victory in the teacher playtest at `?mode=teacher` leaves campaign completion unchanged.

## Saves and Codeplant

Direct visits open a guest game. Guest progress and drafts live in the browser, including eligible saves from earlier releases. Verified Codeplant players have separate storage per player. Reloading a saved mission restores the robot, maze seed and program at the starting tile. Execution position and partial attempts are transient.

A platform launch exchanges `codeplant_sdk_key` with `https://codeplant.co.za` for the game `reactor-logic-foam-run`. The browser removes launch fields from the URL. Only a reload in the same tab can resume a valid session. When a session expires, relaunch from Codeplant. No credentials are required for guest play.

Profile synchronization waits for an authenticated read. If the read fails, relaunch or use guest mode. After a failed write, a pending draft can sync again when the connection returns. Use **Tools → Retry sync** to retry a profile save. **Clear local saves** clears the current player's drafts and progress on that device and closes the local session. It leaves the remote profile intact. Use separate browser profiles on shared computers when local privacy matters.

**Solve** and **Least-cost route** run in the browser. Other Copilot modes give local move guidance unless authenticated tutoring, credit checks and a server-side budget are configured. See [Copilot setup and accounting](docs/copilot.md) before enabling paid requests. Questions are kept out of browser storage.

## Development

Use Node.js 24 with npm. The tests exercise the D1 migration with Node's built-in SQLite module. From a fresh checkout, run the following commands and open [localhost:3000](http://localhost:3000/).

```sh
npm ci
npm start
```

Run `npm run check` to perform the complete local release check. The commands can also run independently.

| Command | Coverage |
| --- | --- |
| `npm run typecheck` | Strict TypeScript and unused declarations in source, functions and tests |
| `npm test` | All nine training combinations, 140 generated examples, scoring, retries, saves, account isolation and mocked Copilot accounting |
| `npm run test:startup` | Start an in-memory dev server on loopback and verify the page, intro video and poster |
| `npm run build` | Production browser assets in `dist/` with a lazy 3D bundle |
| `npm run build:functions` | Compile the Pages API into the ignored `.wrangler/check/` folder |

## Cloudflare Pages

The production project is `reactor-logic-foam-run`. Its production branch is `master`. Pages uses direct uploads from the repository root so Wrangler picks up `functions/api/copilot.ts` alongside the static files. Pushing a Git commit alone does not upload the game.

Run `npm run pages:preview` for a local preview with the Pages runtime. To publish a verified production commit from a clean checkout with an authorized Cloudflare session, run the following commands.

```sh
npm ci
npm run check
npx wrangler pages deploy dist --project-name reactor-logic-foam-run --branch master --commit-hash "$(git rev-parse HEAD)"
```

Confirm the production site serves the bundle named by `dist/index.html`. Play a lesson as a guest, check a reload and verify the local solver. Exercise real account saves and live tutoring in a private environment with designated test accounts before enabling billing. Keep credentials and environment-specific Wrangler configuration outside Git.

## Code map

- [Mission creation](src/game/mission.ts), [generation](src/game/mazeGenerator.ts) and [planning](src/game/routePlanner.ts) build deterministic boards and examples.
- [Blocks](src/game/blocks.ts), [interpreter](src/game/interpreter.ts), [attempts](src/game/attempt.ts) and [scoring](src/game/scoring.ts) define execution and results.
- [GameScene](src/components/GameScene.tsx) manages the 2D fallback and loads [ThreeScene](src/components/ThreeScene.tsx) for WebGL.
- [Saves](src/lib/saves.ts), [platform launch](src/lib/codeplant.ts) and [round recording](src/lib/rounds.ts) separate local progress from network operations.
- [Copilot client](src/game/copilotClient.ts), [local solver](src/game/copilotSolver.ts) and [Pages Function](functions/api/copilot.ts) handle guidance.

## License

The code is licensed under [GNU AGPL v3.0 only](LICENSE). The in-game GitHub link points players to the source.
