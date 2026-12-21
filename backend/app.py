import os
import time
import uuid
from typing import Optional
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.room_manager import RoomManager
from backend.models import ChatMessage


app = FastAPI(title="Multiplayer Blackjack Server")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

room_manager = RoomManager()

# Frontend paths
CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.join(os.path.dirname(CURRENT_DIR), "frontend")


class CreateRoomRequest(BaseModel):
    host_name: str
    deck_count: Optional[int] = 6


@app.post("/api/rooms")
def create_room(req: CreateRoomRequest):
    name = req.host_name.strip() or "Host"
    deck_count = req.deck_count if req.deck_count in (4, 6, 8) else 6
    room = room_manager.create_room(host_name=name, deck_count=deck_count)
    return {"room_code": room.room_code}


@app.get("/api/rooms/{code}")
def get_room_info(code: str):
    room = room_manager.get_room(code)
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    return {
        "room_code": room.room_code,
        "player_count": len([p for p in room.players.values() if p.is_connected]),
        "max_players": 7,
        "phase": room.phase.value
    }


@app.get("/api/rooms/{code}/history")
def get_room_history(code: str):
    room = room_manager.get_room(code)
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    return {"history": room.engine.hand_history}


def _safe_int(value, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


@app.websocket("/ws/{room_code}/{player_id}")
async def websocket_endpoint(websocket: WebSocket, room_code: str, player_id: str):
    player_id = player_id.strip()[:40]
    room = room_manager.get_room(room_code)
    if not room or not player_id:
        await websocket.accept()
        await websocket.send_json({"type": "ERROR", "data": "Room does not exist."})
        await websocket.close()
        return

    await websocket.accept()
    player_name = "Player"

    try:
        init_data = await websocket.receive_json()
        if init_data.get("type") == "JOIN":
            raw_name = init_data.get("name")
            if raw_name is None and isinstance(init_data.get("data"), dict):
                raw_name = init_data["data"].get("name")
            player_name = str(raw_name or "Player").strip()[:20] or "Player"
            player = await room.add_player(player_id, player_name, websocket)
            if not player:
                await websocket.send_json({"type": "ERROR", "data": "Table is full (maximum 7 players)."})
                await websocket.close()
                return
        else:
            await websocket.send_json({"type": "ERROR", "data": "Expected JOIN handshake."})
            await websocket.close()
            return

        while True:
            msg = await websocket.receive_json()
            if not isinstance(msg, dict):
                continue
            msg_type = msg.get("type")
            data = msg.get("data") if isinstance(msg.get("data"), dict) else {}

            if msg_type == "PLACE_BET":
                await room.place_bet(player_id, _safe_int(data.get("bet"), 0))

            elif msg_type == "HIT":
                await room.execute_player_hit(player_id)

            elif msg_type == "STAND":
                await room.execute_player_stand(player_id)

            elif msg_type == "DOUBLE":
                await room.execute_player_double(player_id)

            elif msg_type == "SPLIT":
                await room.execute_player_split(player_id)

            elif msg_type == "SURRENDER":
                await room.execute_player_surrender(player_id)

            elif msg_type == "CHAT":
                text = str(data.get("text", "")).strip()
                if text:
                    chat_msg = ChatMessage(
                        id=f"msg_{uuid.uuid4().hex[:8]}",
                        sender_id=player_id,
                        sender_name=player_name,
                        text=text[:200],
                        timestamp=time.time()
                    )
                    await room.broadcast_chat_message(chat_msg)

            elif msg_type == "EMOJI":
                emoji = str(data.get("emoji", ""))[:4]
                if emoji:
                    await room.broadcast("EMOJI_REACTION", {
                        "player_id": player_id,
                        "emoji": emoji
                    })

            elif msg_type == "HOST_START":
                await room.force_start_next_round(player_id)

            elif msg_type == "HOST_KICK":
                target_id = data.get("target_id")
                if isinstance(target_id, str) and target_id:
                    await room.kick_player(player_id, target_id)

            elif msg_type == "HOST_RESET_CHIPS":
                await room.reset_chip_balances(player_id)

            elif msg_type == "HOST_SETTINGS":
                deck_count = _safe_int(data.get("deck_count"), room.settings.deck_count)
                turn_timeout = _safe_int(data.get("turn_timeout"), room.settings.turn_timeout_seconds)
                betting_timeout = _safe_int(data.get("betting_timeout"), room.settings.betting_timeout_seconds)
                await room.update_room_settings(player_id, deck_count, turn_timeout, betting_timeout)

    except WebSocketDisconnect:
        await room.handle_disconnect(player_id)
    except Exception:
        await room.handle_disconnect(player_id)


# Mount frontend directories at both relative and /static paths
if os.path.isdir(FRONTEND_DIR):
    for subdir in ("css", "js"):
        sub_path = os.path.join(FRONTEND_DIR, subdir)
        if os.path.isdir(sub_path):
            app.mount(f"/{subdir}", StaticFiles(directory=sub_path), name=subdir)
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

    @app.get("/")
    def serve_index():
        return FileResponse(os.path.join(FRONTEND_DIR, "index.html"))
