import asyncio
import random
import string
import time
import uuid
from typing import Dict, List, Optional, Any
from starlette.websockets import WebSocket, WebSocketState

from backend.models import (
    Card, Hand, Player, Dealer, RoomSettings,
    GamePhase, HandResult, TableState, ChatMessage
)
from backend.game_engine import BlackjackEngine


def generate_room_code(length: int = 6) -> str:
    chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(random.choice(chars) for _ in range(length))


class Room:
    def __init__(self, room_code: str, host_name: str, settings: Optional[RoomSettings] = None):
        self.room_code = room_code
        self.settings = settings or RoomSettings()
        self.engine = BlackjackEngine(self.settings)
        self.players: Dict[str, Player] = {}
        self.sockets: Dict[str, WebSocket] = {}
        self.host_player_id: Optional[str] = None
        self.phase: GamePhase = GamePhase.LOBBY
        self.active_turn_player_id: Optional[str] = None
        self.turn_order: List[str] = []
        self.turn_order_index: int = 0
        self.time_remaining: int = 0
        self.timer_task: Optional[asyncio.Task] = None
        self.messages: List[ChatMessage] = []
        self.last_action_text: Optional[str] = None
        self.round_results: Optional[List[Dict[str, Any]]] = None

    def get_available_seat(self) -> Optional[int]:
        occupied = {p.seat for p in self.players.values()}
        for seat in range(7):
            if seat not in occupied:
                return seat
        return None

    def get_player(self, player_id: str) -> Optional[Player]:
        return self.players.get(player_id)

    async def broadcast(self, event_type: str, data: Any = None):
        """Send message to all connected player websockets."""
        payload = {"type": event_type, "data": data}
        stale_player_ids = []

        for p_id, ws in list(self.sockets.items()):
            if ws.client_state == WebSocketState.CONNECTED:
                try:
                    await ws.send_json(payload)
                except Exception:
                    stale_player_ids.append(p_id)
            else:
                stale_player_ids.append(p_id)

        for p_id in stale_player_ids:
            if p_id in self.sockets:
                del self.sockets[p_id]
            if p_id in self.players:
                self.players[p_id].is_connected = False

    def get_table_state(self) -> Dict[str, Any]:
        """Serializes current table state for client consumption."""
        dealer_hand_cards = []
        is_hole_hidden = (
            self.phase not in (GamePhase.DEALER_TURN, GamePhase.ROUND_RESULT)
            and not self.engine.dealer.hand.is_blackjack
        )

        for idx, card in enumerate(self.engine.dealer.hand.cards):
            c_dict = card.model_dump()
            if idx == 1 and is_hole_hidden and self.phase != GamePhase.LOBBY:
                c_dict["hidden"] = True
                c_dict["rank"] = "?"
                c_dict["suit"] = "?"
                c_dict["value"] = 0
            dealer_hand_cards.append(c_dict)

        dealer_val, dealer_soft = self.engine.dealer.hand.compute_values()
        dealer_display_val = 0
        if self.engine.dealer.hand.cards:
            if is_hole_hidden and len(self.engine.dealer.hand.cards) > 0:
                first_card = self.engine.dealer.hand.cards[0]
                dealer_display_val = first_card.value
            else:
                dealer_display_val = dealer_val

        players_list = []
        for p in sorted(self.players.values(), key=lambda x: x.seat):
            p_dict = p.model_dump()
            players_list.append(p_dict)

        return {
            "room_code": self.room_code,
            "phase": self.phase.value,
            "round_number": self.engine.round_number,
            "players": players_list,
            "dealer": {
                "cards": dealer_hand_cards,
                "total_value": dealer_display_val,
                "is_soft": dealer_soft if not is_hole_hidden else False,
                "is_busted": self.engine.dealer.hand.is_busted,
                "is_blackjack": self.engine.dealer.hand.is_blackjack
            },
            "active_turn_player_id": self.active_turn_player_id,
            "time_remaining": self.time_remaining,
            "cards_remaining_in_shoe": self.engine.shoe.remaining,
            "cut_card_reached": self.engine.shoe.cut_card_reached,
            "settings": self.settings.model_dump(),
            "last_action_text": self.last_action_text,
            "round_results": self.round_results,
            "host_player_id": self.host_player_id,
            "history_count": len(self.engine.hand_history)
        }

    async def broadcast_state(self):
        state = self.get_table_state()
        await self.broadcast("TABLE_STATE", state)

    async def add_player(self, player_id: str, name: str, websocket: WebSocket) -> Optional[Player]:
        # Handle rejoining player
        if player_id in self.players:
            player = self.players[player_id]
            player.name = name  # Update display name if changed
            player.is_connected = True
            self.sockets[player_id] = websocket
            await self.broadcast_state()
            return player

        seat = self.get_available_seat()
        if seat is None:
            return None

        is_first = (len(self.players) == 0)
        player = Player(
            id=player_id,
            name=name,
            seat=seat,
            chips=1000,
            is_host=is_first,
            is_connected=True
        )
        self.players[player_id] = player
        self.sockets[player_id] = websocket

        if is_first:
            self.host_player_id = player_id

        self.add_system_message(f"{player.name} sat down at Seat {seat + 1}.")
        await self.broadcast_state()
        return player

    def remove_player_socket(self, player_id: str):
        if player_id in self.sockets:
            del self.sockets[player_id]
        if player_id in self.players:
            self.players[player_id].is_connected = False

    async def handle_disconnect(self, player_id: str):
        self.remove_player_socket(player_id)
        player = self.players.get(player_id)
        if player:
            self.add_system_message(f"{player.name} disconnected.")
            # If during their active turn, auto-stand their hand
            if self.phase == GamePhase.PLAYER_TURNS and self.active_turn_player_id == player_id:
                await self.execute_player_stand(player_id, is_timeout=True)

            # Reassign host if host left
            if player.is_host:
                player.is_host = False
                connected_players = [p for p in self.players.values() if p.is_connected]
                if connected_players:
                    new_host = connected_players[0]
                    new_host.is_host = True
                    self.host_player_id = new_host.id
                    self.add_system_message(f"{new_host.name} is now the table host.")

        await self.broadcast_state()

    def add_system_message(self, text: str):
        msg = ChatMessage(
            id=f"sys_{uuid.uuid4().hex[:8]}",
            sender_id="system",
            sender_name="House",
            text=text,
            timestamp=time.time(),
            is_system=True
        )
        self.messages.append(msg)
        if len(self.messages) > 60:
            self.messages.pop(0)

    async def broadcast_chat_message(self, msg: ChatMessage):
        self.messages.append(msg)
        if len(self.messages) > 60:
            self.messages.pop(0)
        await self.broadcast("CHAT_MESSAGE", msg.model_dump())

    def cancel_timer(self):
        current = asyncio.current_task()
        # Do not cancel the currently executing countdown task when it triggers the next phase.
        if self.timer_task and self.timer_task is not current and not self.timer_task.done():
            self.timer_task.cancel()
        self.timer_task = None
        self.time_remaining = 0

    # ---------------- GAME FLOW ---------------- #

    async def start_betting_phase(self):
        self.cancel_timer()
        self.phase = GamePhase.BETTING
        self.round_results = None
        self.last_action_text = "Place your bets!"
        self.active_turn_player_id = None
        self.engine.dealer.hand = Hand(id=f"dealer_{self.engine.round_number + 1}")

        # Reset player betting state for new round
        for p in self.players.values():
            p.hands.clear()
            p.active_hand_index = 0
            p.current_bet = 0
            p.is_ready = False

        duration = self.settings.betting_timeout_seconds
        self.time_remaining = duration
        await self.broadcast_state()

        async def betting_countdown():
            try:
                while self.time_remaining > 0:
                    await asyncio.sleep(1)
                    self.time_remaining -= 1
                    await self.broadcast("TIMER_TICK", {"time_remaining": self.time_remaining})
                # When betting ends, deal cards
                await self.start_dealing_phase()
            except asyncio.CancelledError:
                pass

        self.timer_task = asyncio.create_task(betting_countdown())

    async def place_bet(self, player_id: str, bet: int) -> bool:
        player = self.players.get(player_id)
        if not player or self.phase != GamePhase.BETTING or player.is_ready:
            return False

        if bet < self.settings.min_bet or bet > self.settings.max_bet:
            return False

        if bet > player.chips:
            return False

        # Deduct bet from chip balance
        player.chips -= bet
        player.current_bet = bet
        player.is_ready = True
        self.last_action_text = f"{player.name} placed a bet of ${bet}."

        await self.broadcast_state()

        # If all connected players have bet, advance immediately!
        connected_players = [p for p in self.players.values() if p.is_connected]
        if connected_players and all(p.is_ready for p in connected_players):
            self.cancel_timer()
            await self.start_dealing_phase()

        return True

    async def start_dealing_phase(self):
        self.cancel_timer()
        # Find active players who placed a bet
        active_players = [p for p in self.players.values() if p.is_connected and p.current_bet > 0]
        active_players.sort(key=lambda x: x.seat)

        if not active_players:
            self.last_action_text = "No bets placed. Waiting for players..."
            self.phase = GamePhase.LOBBY
            await self.broadcast_state()
            return

        self.phase = GamePhase.DEALING
        self.last_action_text = "Dealing cards..."
        await self.broadcast_state()

        # Slight pause for dealing sensation
        await asyncio.sleep(1.2)

        deal_result = self.engine.deal_initial_cards(active_players)
        await self.broadcast_state()

        if deal_result["dealer_has_bj"]:
            self.last_action_text = "Dealer has Blackjack!"
            await asyncio.sleep(2)
            await self.resolve_round(active_players)
            return

        if deal_result["all_done"]:
            self.last_action_text = "All players have Blackjack!"
            await asyncio.sleep(2)
            await self.resolve_round(active_players)
            return

        # Prepare turn order for players whose hands are not stood (e.g. non-blackjack)
        self.turn_order = [
            p.id for p in active_players
            if not all(h.is_stood for h in p.hands)
        ]
        self.turn_order_index = 0

        if self.turn_order:
            self.phase = GamePhase.PLAYER_TURNS
            await self.start_player_turn(self.turn_order[0])
        else:
            # All players stood (e.g. naturals), dealer plays
            await self.start_dealer_turn()

    async def start_player_turn(self, player_id: str):
        self.cancel_timer()
        player = self.players.get(player_id)
        if not player or not player.is_connected:
            await self.advance_to_next_player()
            return

        # Ensure active hand is valid
        if not self.engine.advance_player_hand_or_turn(player):
            await self.advance_to_next_player()
            return

        self.active_turn_player_id = player_id
        hand_idx = player.active_hand_index
        hand_desc = f"Hand #{hand_idx + 1}" if len(player.hands) > 1 else ""
        self.last_action_text = f"{player.name}'s turn {hand_desc}".strip()

        duration = self.settings.turn_timeout_seconds
        self.time_remaining = duration
        await self.broadcast_state()

        async def turn_countdown():
            try:
                while self.time_remaining > 0:
                    await asyncio.sleep(1)
                    self.time_remaining -= 1
                    await self.broadcast("TIMER_TICK", {"time_remaining": self.time_remaining})
                # Timeout: auto-stand
                await self.execute_player_stand(player_id, is_timeout=True)
            except asyncio.CancelledError:
                pass

        self.timer_task = asyncio.create_task(turn_countdown())

    async def execute_player_hit(self, player_id: str) -> bool:
        if self.phase != GamePhase.PLAYER_TURNS or self.active_turn_player_id != player_id:
            return False

        player = self.players.get(player_id)
        if not player or player.active_hand_index >= len(player.hands):
            return False

        hand = player.hands[player.active_hand_index]
        if hand.is_stood or hand.is_busted or hand.is_surrendered:
            return False

        card, is_busted, is_21 = self.engine.player_hit(player)
        action_msg = f"{player.name} hits: {card.rank}{card.display_suit}"
        if is_busted:
            action_msg += f" - Bust ({hand.total_value})!"
        elif is_21:
            action_msg += " - 21!"
        self.last_action_text = action_msg

        await self.broadcast_state()

        if is_busted or is_21:
            # Check if this player has another split hand to play
            if self.engine.advance_player_hand_or_turn(player):
                await self.start_player_turn(player_id)
            else:
                await self.advance_to_next_player()
        else:
            # Reset countdown timer for next action on the same hand
            self.time_remaining = self.settings.turn_timeout_seconds

        return True

    async def execute_player_stand(self, player_id: str, is_timeout: bool = False) -> bool:
        if self.phase != GamePhase.PLAYER_TURNS or self.active_turn_player_id != player_id:
            return False

        player = self.players.get(player_id)
        if not player or player.active_hand_index >= len(player.hands):
            return False

        hand = player.hands[player.active_hand_index]
        hand.is_stood = True

        reason = " (Auto-Stand: Time Out)" if is_timeout else ""
        self.last_action_text = f"{player.name} stands at {hand.total_value}{reason}."
        await self.broadcast_state()

        # Check if another split hand remains
        if self.engine.advance_player_hand_or_turn(player):
            await self.start_player_turn(player_id)
        else:
            await self.advance_to_next_player()

        return True

    async def execute_player_double(self, player_id: str) -> bool:
        if self.phase != GamePhase.PLAYER_TURNS or self.active_turn_player_id != player_id:
            return False

        player = self.players.get(player_id)
        if not player or player.active_hand_index >= len(player.hands):
            return False

        hand = player.hands[player.active_hand_index]
        if not hand.can_double or player.chips < hand.bet:
            return False

        card, is_busted, is_21 = self.engine.player_double(player)
        action_msg = f"{player.name} doubles down! Receives {card.rank}{card.display_suit}"
        if is_busted:
            action_msg += f" - Bust ({hand.total_value})!"
        else:
            action_msg += f" - Total: {hand.total_value}"
        self.last_action_text = action_msg

        await self.broadcast_state()

        if self.engine.advance_player_hand_or_turn(player):
            await self.start_player_turn(player_id)
        else:
            await self.advance_to_next_player()

        return True

    async def execute_player_split(self, player_id: str) -> bool:
        if self.phase != GamePhase.PLAYER_TURNS or self.active_turn_player_id != player_id:
            return False

        player = self.players.get(player_id)
        if not player or player.active_hand_index >= len(player.hands):
            return False

        hand = player.hands[player.active_hand_index]
        if not hand.can_split or len(player.hands) >= 4 or player.chips < hand.bet:
            return False

        h1, h2 = self.engine.player_split(player)
        self.last_action_text = f"{player.name} splits pairs into two hands!"
        await self.broadcast_state()

        # If both hands are stood (e.g. split aces), check next
        if self.engine.advance_player_hand_or_turn(player):
            await self.start_player_turn(player_id)
        else:
            await self.advance_to_next_player()

        return True

    async def execute_player_surrender(self, player_id: str) -> bool:
        if self.phase != GamePhase.PLAYER_TURNS or self.active_turn_player_id != player_id:
            return False

        player = self.players.get(player_id)
        if not player or player.active_hand_index >= len(player.hands):
            return False

        hand = player.hands[player.active_hand_index]
        if not hand.can_surrender:
            return False

        refund = self.engine.player_surrender(player)
        self.last_action_text = f"{player.name} surrenders hand (refunded ${refund})."
        await self.broadcast_state()

        if self.engine.advance_player_hand_or_turn(player):
            await self.start_player_turn(player_id)
        else:
            await self.advance_to_next_player()

        return True

    async def advance_to_next_player(self):
        self.turn_order_index += 1
        if self.turn_order_index < len(self.turn_order):
            next_id = self.turn_order[self.turn_order_index]
            await self.start_player_turn(next_id)
        else:
            await self.start_dealer_turn()

    async def start_dealer_turn(self):
        self.cancel_timer()
        self.phase = GamePhase.DEALER_TURN
        self.active_turn_player_id = None
        self.last_action_text = "Dealer's turn..."
        await self.broadcast_state()

        await asyncio.sleep(1.2)

        # Check if all player hands busted or surrendered
        all_players = [p for p in self.players.values() if p.current_bet > 0]
        if not all_players:
            self.phase = GamePhase.LOBBY
            self.last_action_text = "No active hands. Waiting for next round."
            await self.broadcast_state()
            return

        all_lost_or_surrendered = all(
            all(h.is_busted or h.is_surrendered for h in p.hands)
            for p in all_players
        )

        if all_lost_or_surrendered:
            for c in self.engine.dealer.hand.cards:
                c.hidden = False
            self.last_action_text = f"All players busted or surrendered. Dealer reveals {self.engine.dealer.hand.total_value}."
            await self.broadcast_state()
            await asyncio.sleep(1.5)
        else:
            for c in self.engine.dealer.hand.cards:
                c.hidden = False
            await self.broadcast_state()
            await asyncio.sleep(1.0)

            while True:
                total, is_soft = self.engine.dealer.hand.compute_values()
                if total > 17 or (total == 17 and (self.settings.dealer_stands_on_soft_17 or not is_soft)):
                    break
                await asyncio.sleep(0.9)
                new_card = self.engine.shoe.draw(hidden=False)
                self.engine.dealer.hand.cards.append(new_card)
                self.last_action_text = f"Dealer hits: {new_card.rank}{new_card.display_suit}"
                await self.broadcast_state()

            d_total = self.engine.dealer.hand.total_value
            if d_total > 21:
                self.engine.dealer.hand.is_busted = True
                self.last_action_text = f"Dealer busts with {d_total}!"
            else:
                self.last_action_text = f"Dealer stands with {d_total}."
            self.engine.dealer.hand.is_stood = True
            await self.broadcast_state()
            await asyncio.sleep(1.2)

        await self.resolve_round(all_players)

    async def resolve_round(self, active_players: List[Player]):
        self.cancel_timer()
        self.phase = GamePhase.ROUND_RESULT
        self.active_turn_player_id = None

        summaries = self.engine.resolve_payouts(active_players)
        self.round_results = summaries

        if self.engine.shoe.cut_card_reached:
            self.add_system_message("Cut card reached! Shoe will be reshuffled for the next round.")

        await self.broadcast_state()

        # Cooldown timer before next betting phase
        cooldown = 7
        self.time_remaining = cooldown

        async def round_result_countdown():
            try:
                while self.time_remaining > 0:
                    await asyncio.sleep(1)
                    self.time_remaining -= 1
                    await self.broadcast("TIMER_TICK", {"time_remaining": self.time_remaining})
                await self.start_betting_phase()
            except asyncio.CancelledError:
                pass

        self.timer_task = asyncio.create_task(round_result_countdown())

    # ---------------- HOST CONTROLS ---------------- #

    async def kick_player(self, host_id: str, target_id: str) -> bool:
        if host_id != self.host_player_id or target_id == self.host_player_id:
            return False

        target = self.players.get(target_id)
        if not target:
            return False

        target_name = target.name
        ws = self.sockets.get(target_id)
        if ws:
            try:
                await ws.send_json({"type": "KICKED", "data": "You have been removed from the table by the host."})
                await ws.close()
            except Exception:
                pass
            del self.sockets[target_id]

        was_active_turn = (self.phase == GamePhase.PLAYER_TURNS and self.active_turn_player_id == target_id)
        if target_id in self.turn_order:
            kicked_idx = self.turn_order.index(target_id)
            self.turn_order.pop(kicked_idx)
            if kicked_idx < self.turn_order_index:
                self.turn_order_index -= 1

        del self.players[target_id]
        self.add_system_message(f"{target_name} was kicked by the host.")

        if was_active_turn:
            if self.turn_order_index < len(self.turn_order):
                await self.start_player_turn(self.turn_order[self.turn_order_index])
            else:
                await self.start_dealer_turn()
        else:
            await self.broadcast_state()

        return True

    async def reset_chip_balances(self, host_id: str) -> bool:
        if host_id != self.host_player_id:
            return False

        if self.phase in (GamePhase.DEALING, GamePhase.PLAYER_TURNS, GamePhase.DEALER_TURN):
            self.add_system_message("Cannot reset chips during an active hand.")
            await self.broadcast_state()
            return False

        for p in self.players.values():
            p.chips = 1000
            p.current_bet = 0
            p.is_ready = False

        self.add_system_message("Host reset all player chip balances to $1,000.")
        await self.broadcast_state()
        return True

    async def update_room_settings(self, host_id: str, deck_count: int, turn_timeout: int, betting_timeout: int) -> bool:
        if host_id != self.host_player_id:
            return False

        can_change_shoe = self.phase in (GamePhase.LOBBY, GamePhase.ROUND_RESULT)
        if can_change_shoe and deck_count in (4, 6, 8) and deck_count != self.settings.deck_count:
            self.settings.deck_count = deck_count
            self.engine.set_deck_count(deck_count)

        if 10 <= turn_timeout <= 60:
            self.settings.turn_timeout_seconds = turn_timeout

        if 5 <= betting_timeout <= 30:
            self.settings.betting_timeout_seconds = betting_timeout

        self.add_system_message(
            f"Host updated table settings ({self.settings.deck_count} decks, "
            f"{self.settings.turn_timeout_seconds}s turn, {self.settings.betting_timeout_seconds}s betting)."
        )
        await self.broadcast_state()
        return True

    async def force_start_next_round(self, host_id: str) -> bool:
        if host_id != self.host_player_id:
            return False

        if self.phase in (GamePhase.LOBBY, GamePhase.ROUND_RESULT):
            await self.start_betting_phase()
            return True
        elif self.phase == GamePhase.BETTING:
            self.cancel_timer()
            await self.start_dealing_phase()
            return True
        return False


class RoomManager:
    def __init__(self):
        self.rooms: Dict[str, Room] = {}

    def create_room(self, host_name: str, deck_count: int = 6) -> Room:
        code = generate_room_code()
        while code in self.rooms:
            code = generate_room_code()

        settings = RoomSettings(deck_count=deck_count)
        room = Room(room_code=code, host_name=host_name, settings=settings)
        self.rooms[code] = room
        return room

    def get_room(self, code: str) -> Optional[Room]:
        return self.rooms.get(code.upper())

    def cleanup_empty_rooms(self):
        to_delete = []
        for code, room in self.rooms.items():
            connected = any(p.is_connected for p in room.players.values())
            if not connected and len(room.sockets) == 0:
                to_delete.append(code)
        for code in to_delete:
            room = self.rooms[code]
            room.cancel_timer()
            del self.rooms[code]
