import asyncio
import json
import socket
import threading
import time
import urllib.request
import uvicorn
import websockets
from backend.app import app


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


async def recv_type(ws, expected: str, timeout: float = 5.0):
    deadline = time.monotonic() + timeout
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise AssertionError(f"Timed out waiting for {expected}")
        msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=remaining))
        if msg.get("type") == expected:
            return msg


async def run_flow(port: int):
    base = f"http://127.0.0.1:{port}"
    req = urllib.request.Request(
        f"{base}/api/rooms",
        data=json.dumps({"host_name": "Alice", "deck_count": 6}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        assert resp.status == 200
        room_code = json.loads(resp.read().decode())["room_code"]

    with urllib.request.urlopen(f"{base}/api/rooms/{room_code}", timeout=5) as resp:
        info = json.loads(resp.read().decode())
        assert info["room_code"] == room_code

    ws_url1 = f"ws://127.0.0.1:{port}/ws/{room_code}/player_alice"
    ws_url2 = f"ws://127.0.0.1:{port}/ws/{room_code}/player_bob"

    async with websockets.connect(ws_url1) as ws1, websockets.connect(ws_url2) as ws2:
        await ws1.send(json.dumps({"type": "JOIN", "name": "Alice"}))
        s1 = await recv_type(ws1, "TABLE_STATE")
        assert s1["data"]["players"][0]["is_host"] is True

        await ws2.send(json.dumps({"type": "JOIN", "name": "Bob"}))
        s2 = await recv_type(ws2, "TABLE_STATE")
        assert len(s2["data"]["players"]) == 2

        await ws1.send(json.dumps({"type": "CHAT", "data": {"text": "Good luck!"}}))
        chat_bob = await recv_type(ws2, "CHAT_MESSAGE")
        assert chat_bob["data"]["text"] == "Good luck!"
        await recv_type(ws1, "CHAT_MESSAGE")

        await ws2.send(json.dumps({"type": "EMOJI", "data": {"emoji": "🔥"}}))
        emoji_alice = await recv_type(ws1, "EMOJI_REACTION")
        assert emoji_alice["data"]["emoji"] == "🔥"

        # Malformed numeric payloads should not disconnect the socket.
        await ws1.send(json.dumps({"type": "PLACE_BET", "data": {"bet": "not-a-number"}}))

        await ws1.send(json.dumps({"type": "HOST_START"}))
        while True:
            state = await recv_type(ws1, "TABLE_STATE")
            if state["data"]["phase"] == "BETTING":
                break

        await ws1.send(json.dumps({"type": "PLACE_BET", "data": {"bet": 50}}))
        # Second bet in the same round must be ignored (no double deduction).
        await ws1.send(json.dumps({"type": "PLACE_BET", "data": {"bet": 100}}))
        await ws2.send(json.dumps({"type": "PLACE_BET", "data": {"bet": 100}}))

        latest = None
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            msg = await recv_type(ws1, "TABLE_STATE", timeout=max(0.5, deadline - time.monotonic()))
            latest = msg["data"]
            if latest["phase"] in ("PLAYER_TURNS", "ROUND_RESULT"):
                break

        assert latest is not None and latest["phase"] in ("PLAYER_TURNS", "ROUND_RESULT")
        alice = next(p for p in latest["players"] if p["id"] == "player_alice")
        assert alice["current_bet"] == 50

        if latest["phase"] == "PLAYER_TURNS":
            turn = latest["active_turn_player_id"]
            if turn == "player_alice":
                await ws1.send(json.dumps({"type": "STAND"}))
            elif turn == "player_bob":
                await ws2.send(json.dumps({"type": "STAND"}))

    print(f"E2E flow passed on room {room_code} (phase reached: {latest['phase']})")


def main():
    port = find_free_port()
    t = threading.Thread(
        target=lambda: uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning"),
        daemon=True,
    )
    t.start()
    time.sleep(1.0)
    asyncio.run(run_flow(port))


if __name__ == "__main__":
    main()
