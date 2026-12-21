import enum
from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field


class GamePhase(str, enum.Enum):
    LOBBY = "LOBBY"
    BETTING = "BETTING"
    DEALING = "DEALING"
    PLAYER_TURNS = "PLAYER_TURNS"
    DEALER_TURN = "DEALER_TURN"
    ROUND_RESULT = "ROUND_RESULT"


class HandResult(str, enum.Enum):
    PLAYING = "PLAYING"
    BLACKJACK = "BLACKJACK"
    WIN = "WIN"
    LOSE = "LOSE"
    PUSH = "PUSH"
    BUST = "BUST"
    SURRENDER = "SURRENDER"


class Card(BaseModel):
    id: str
    suit: str  # 'S', 'H', 'D', 'C'
    rank: str  # '2', '3', ..., '10', 'J', 'Q', 'K', 'A'
    value: int  # Base value: Ace is 11 by default, faces are 10
    hidden: bool = False

    @property
    def display_suit(self) -> str:
        mapping = {'S': '♠', 'H': '♥', 'D': '♦', 'C': '♣'}
        return mapping.get(self.suit, self.suit)

    @property
    def is_red(self) -> bool:
        return self.suit in ('H', 'D')


class Hand(BaseModel):
    id: str
    cards: List[Card] = Field(default_factory=list)
    bet: int = 0
    is_doubled: bool = False
    is_surrendered: bool = False
    is_stood: bool = False
    is_busted: bool = False
    is_blackjack: bool = False
    is_split_hand: bool = False
    result: HandResult = HandResult.PLAYING
    payout: int = 0
    net_chips: int = 0

    def compute_values(self) -> tuple[int, bool]:
        """
        Returns (best_total, is_soft).
        Soft means an Ace is counted as 11 without busting.
        """
        total = 0
        aces = 0
        for card in self.cards:
            if card.hidden:
                continue
            if card.rank == 'A':
                aces += 1
                total += 11
            elif card.rank in ('K', 'Q', 'J'):
                total += 10
            else:
                total += int(card.rank)

        while total > 21 and aces > 0:
            total -= 10
            aces -= 1

        is_soft = (aces > 0 and total <= 21)
        return total, is_soft

    @property
    def total_value(self) -> int:
        total, _ = self.compute_values()
        return total

    @property
    def is_soft(self) -> bool:
        _, soft = self.compute_values()
        return soft

    @property
    def can_split(self) -> bool:
        if len(self.cards) != 2 or self.is_doubled or self.is_surrendered or self.is_stood or self.is_busted:
            return False
        c1, c2 = self.cards[0], self.cards[1]
        c1_val = 10 if c1.rank in ('10', 'J', 'Q', 'K') else (11 if c1.rank == 'A' else int(c1.rank))
        c2_val = 10 if c2.rank in ('10', 'J', 'Q', 'K') else (11 if c2.rank == 'A' else int(c2.rank))
        return c1.rank == c2.rank or c1_val == c2_val

    @property
    def can_double(self) -> bool:
        return (
            len(self.cards) == 2
            and not self.is_doubled
            and not self.is_stood
            and not self.is_busted
            and not self.is_surrendered
        )

    @property
    def can_surrender(self) -> bool:
        return len(self.cards) == 2 and not self.is_split_hand and not self.is_doubled and not self.is_stood and not self.is_busted


class Player(BaseModel):
    id: str
    name: str
    seat: int  # 0 to 6
    chips: int = 1000
    current_bet: int = 0
    hands: List[Hand] = Field(default_factory=list)
    active_hand_index: int = 0
    is_ready: bool = False
    is_connected: bool = True
    is_host: bool = False
    auto_stand: bool = False


class Dealer(BaseModel):
    hand: Hand = Field(default_factory=lambda: Hand(id="dealer_hand"))


class RoomSettings(BaseModel):
    deck_count: int = 6  # 4, 6, or 8
    turn_timeout_seconds: int = 20
    betting_timeout_seconds: int = 15
    min_bet: int = 10
    max_bet: int = 500
    dealer_stands_on_soft_17: bool = True
    blackjack_payout_multiplier: float = 1.5  # 3:2


class ChatMessage(BaseModel):
    id: str
    sender_id: str
    sender_name: str
    text: str
    timestamp: float
    is_system: bool = False


class TableState(BaseModel):
    room_code: str
    phase: GamePhase = GamePhase.LOBBY
    round_number: int = 0
    players: List[Player] = Field(default_factory=list)
    dealer: Dealer = Field(default_factory=Dealer)
    active_turn_player_id: Optional[str] = None
    active_turn_hand_index: int = 0
    time_remaining: int = 0
    cards_remaining_in_shoe: int = 0
    cut_card_reached: bool = False
    settings: RoomSettings = Field(default_factory=RoomSettings)
    messages: List[ChatMessage] = Field(default_factory=list)
    last_action_text: Optional[str] = None
    round_results: Optional[List[Dict[str, Any]]] = None
