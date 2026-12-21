# Multiplayer Blackjack

A real-time multiplayer Blackjack web app built with FastAPI WebSockets and vanilla JavaScript. Up to 7 players share a table against an automated dealer over LAN/local server, plus a browser-only Solo mode deployed on GitHub Pages.

Live demo (Solo mode): https://lekhantank.github.io/blackjack-multiplayer/

## Features

- **Standard table rules:** dealer stands on 17 (including soft 17), natural blackjack pays 3:2, with hit, stand, double down, split (up to 4 hands, split aces receive one card), and surrender.
- **Multi-deck shoe:** 4, 6, or 8 decks with a randomized cut card placed at 20–28% remaining to trigger reshuffling on the next round.
- **Solo mode on GitHub Pages:** static browser-only engine (`frontend/js/local_game.js`) implementing the same interface and rules as `TableSocket` so the game plays without a backend.
- **Authoritative WebSocket state:** when running `python run.py`, the server validates bets, turns, splits, and payouts and broadcasts live state updates and countdown ticks.
- **Room controls & social:** 6-character room codes, invite links, in-room chat, floating emoji reactions, host kick/reset/settings controls, and per-session hand history (last 30 rounds).
- **Web Audio sound effects:** procedural card deal, chip clink, shuffle, win, and bust sounds synthesized directly in the browser (no audio asset files).
- **Table themes:** six selectable felt themes persisted in `localStorage`.

## Running locally

```bash
pip install -r requirements.txt
python run.py
```

`run.py` binds to `0.0.0.0:8000`, prints both `localhost` and your LAN URL so friends on the same Wi-Fi can join, and opens the browser (pass `--no-browser` to skip auto-opening).

## Testing

```bash
# Unit and room state-machine tests
python -m pytest backend/test_engine.py

# End-to-end REST + WebSocket smoke test (starts a temporary server)
python -m backend.test_e2e
```

## Architecture

```text
run.py                    Launcher with LAN IP discovery
backend/
  app.py                  FastAPI routes, static serving, WebSocket message loop
  models.py               Pydantic models for cards, hands, players, rooms, settings
  game_engine.py          Shoe, cut-card logic, hand actions, dealer turn, payout math
  room_manager.py         Room lifecycle, turn order, timers, host controls
  test_engine.py          Unit tests for engine rules and room invariants
  test_e2e.py             REST + WebSocket integration check
frontend/
  index.html              Lobby, table layout, controls, chat drawer, modals
  css/style.css           Table styling and felt themes
  js/app.js               State sync, betting/action controls, modals, reconnect logic
  js/table_view.js        Dealer/seat/card/chip-stack DOM rendering
  js/socket.js            WebSocket client wrapper
  js/local_game.js        Browser-only Solo engine matching the TableSocket interface
  js/chat.js              Chat drawer and floating emoji reactions
  js/audio.js             Procedural Web Audio sound synthesizer
```

## Limitations

- GitHub Pages runs the browser-only **Solo** mode; multiplayer rooms require running `python run.py` (or hosting the FastAPI backend on a WebSocket-capable host).
- Room state and hand history live in memory inside a single server process, so restarting the server clears active tables.
- Insurance and side bets are not implemented.
- Designed for trusted LAN / friendly play (no user accounts or authentication).
