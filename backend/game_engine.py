import random
import uuid
from typing import List, Optional, Tuple, Dict, Any
from backend.models import (
    Card, Hand, Player, Dealer, RoomSettings,
    HandResult
)


SUITS = ['S', 'H', 'D', 'C']
RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']


def get_card_base_value(rank: str) -> int:
    if rank == 'A':
        return 11
    if rank in ('K', 'Q', 'J', '10'):
        return 10
    return int(rank)


class Shoe:
    def __init__(self, deck_count: int = 6):
        self.deck_count = deck_count
        self.cards: List[Card] = []
        self.cut_card_reached: bool = False
        self.cut_card_index: int = 0
        self.reset_and_shuffle()

    def reset_and_shuffle(self):
        self.cards.clear()
        for deck_num in range(self.deck_count):
            for suit in SUITS:
                for rank in RANKS:
                    c = Card(
                        id=f"card_{deck_num}_{suit}_{rank}_{uuid.uuid4().hex[:6]}",
                        suit=suit,
                        rank=rank,
                        value=get_card_base_value(rank),
                        hidden=False
                    )
                    self.cards.append(c)

        random.shuffle(self.cards)
        # Place realistic cut card between 70% and 80% through the shoe
        # When shoe reaches this index, a reshuffle is triggered for the next round
        total = len(self.cards)
        self.cut_card_index = int(total * random.uniform(0.20, 0.28))
        self.cut_card_reached = False

    def draw(self, hidden: bool = False) -> Card:
        if len(self.cards) == 0:
            self.reset_and_shuffle()

        card = self.cards.pop()
        card.hidden = hidden

        if len(self.cards) <= self.cut_card_index:
            self.cut_card_reached = True

        return card

    @property
    def remaining(self) -> int:
        return len(self.cards)


class BlackjackEngine:
    def __init__(self, settings: Optional[RoomSettings] = None):
        self.settings = settings or RoomSettings()
        self.shoe = Shoe(deck_count=self.settings.deck_count)
        self.dealer = Dealer()
        self.round_number = 0
        self.hand_history: List[Dict[str, Any]] = []

    def set_deck_count(self, count: int):
        if count in (4, 6, 8):
            self.settings.deck_count = count
            self.shoe = Shoe(deck_count=count)

    def is_natural_blackjack(self, hand: Hand) -> bool:
        if len(hand.cards) != 2:
            return False
        total, _ = hand.compute_values()
        if total != 21:
            return False
        ranks = {hand.cards[0].rank, hand.cards[1].rank}
        has_ace = 'A' in ranks
        has_ten = any(r in ('10', 'J', 'Q', 'K') for r in ranks)
        return has_ace and has_ten

    def deal_initial_cards(self, active_players: List[Player]) -> Dict[str, Any]:
        """
        Deals initial two cards to each active player and the dealer.
        Dealer gets 1 face-up card and 1 face-down hole card.
        """
        # Reshuffle if cut card was reached in a previous round
        if self.shoe.cut_card_reached:
            self.shoe.reset_and_shuffle()

        self.round_number += 1
        self.dealer.hand = Hand(id=f"dealer_{self.round_number}")

        # Reset hands for all active players
        for p in active_players:
            p.hands.clear()
            p.active_hand_index = 0
            # Initialize hand with the placed bet
            hand = Hand(
                id=f"hand_{p.id}_{self.round_number}_0",
                bet=p.current_bet
            )
            p.hands.append(hand)

        # Deal 1st card to players, then dealer
        for p in active_players:
            p.hands[0].cards.append(self.shoe.draw(hidden=False))
        self.dealer.hand.cards.append(self.shoe.draw(hidden=False))

        # Deal 2nd card to players, then dealer (hidden hole card)
        for p in active_players:
            p.hands[0].cards.append(self.shoe.draw(hidden=False))
        self.dealer.hand.cards.append(self.shoe.draw(hidden=True))

        # Check for natural blackjacks
        dealer_has_bj = self.is_natural_blackjack(self.dealer.hand)

        player_bj_count = 0
        for p in active_players:
            h = p.hands[0]
            if self.is_natural_blackjack(h):
                h.is_blackjack = True
                h.is_stood = True
                player_bj_count += 1

        # If dealer has blackjack, reveal hole card immediately
        if dealer_has_bj:
            self.dealer.hand.cards[1].hidden = False
            self.dealer.hand.is_blackjack = True
            self.dealer.hand.is_stood = True
            return {
                "dealer_has_bj": True,
                "player_bj_count": player_bj_count,
                "all_done": True
            }

        # Check if all players have natural blackjack
        all_players_have_bj = len(active_players) > 0 and player_bj_count == len(active_players)
        return {
            "dealer_has_bj": False,
            "player_bj_count": player_bj_count,
            "all_done": all_players_have_bj
        }

    def player_hit(self, player: Player) -> Tuple[Card, bool, bool]:
        """
        Deals one card to the active hand.
        Returns (card, is_busted, is_21).
        """
        hand = player.hands[player.active_hand_index]
        card = self.shoe.draw(hidden=False)
        hand.cards.append(card)

        total = hand.total_value
        is_busted = total > 21
        is_21 = total == 21

        if is_busted:
            hand.is_busted = True
            hand.is_stood = True
            hand.result = HandResult.BUST
        elif is_21:
            hand.is_stood = True

        return card, is_busted, is_21

    def player_stand(self, player: Player) -> bool:
        """
        Marks current hand as stood.
        Returns True if player has more split hands to play, False if player is finished.
        """
        hand = player.hands[player.active_hand_index]
        hand.is_stood = True

        if player.active_hand_index + 1 < len(player.hands):
            player.active_hand_index += 1
            return True
        return False

    def player_double(self, player: Player) -> Tuple[Card, bool, bool]:
        """
        Doubles the bet on the active hand, deals exactly 1 card, and auto-stands.
        Deducts the additional bet from player's chip balance.
        Returns (card, is_busted, is_21).
        """
        hand = player.hands[player.active_hand_index]
        additional_bet = hand.bet
        player.chips -= additional_bet
        hand.bet += additional_bet
        hand.is_doubled = True

        card, is_busted, is_21 = self.player_hit(player)
        hand.is_stood = True
        return card, is_busted, is_21

    def player_split(self, player: Player) -> Tuple[Hand, Hand]:
        """
        Splits current pair into two hands.
        Deducts matching bet for the second hand.
        Deals 1 card to each hand.
        """
        h1 = player.hands[player.active_hand_index]
        additional_bet = h1.bet
        player.chips -= additional_bet

        c1 = h1.cards[0]
        c2 = h1.cards[1]

        h1.cards = [c1]
        h1.is_split_hand = True

        h2 = Hand(
            id=f"hand_{player.id}_{self.round_number}_{len(player.hands)}",
            cards=[c2],
            bet=additional_bet,
            is_split_hand=True
        )
        player.hands.insert(player.active_hand_index + 1, h2)

        # Deal one new card to both split hands
        h1.cards.append(self.shoe.draw(hidden=False))
        h2.cards.append(self.shoe.draw(hidden=False))

        # Check for 21 on split hands
        if h1.total_value == 21:
            h1.is_stood = True
        if h2.total_value == 21:
            h2.is_stood = True

        # Special split aces rule: if aces were split, they typically get 1 card and stand
        if c1.rank == 'A' and c2.rank == 'A':
            h1.is_stood = True
            h2.is_stood = True

        return h1, h2

    def player_surrender(self, player: Player) -> int:
        """
        Surrenders the hand. 50% of the bet is returned to the player.
        Returns the refunded chip amount.
        """
        hand = player.hands[player.active_hand_index]
        refund = hand.bet // 2
        player.chips += refund
        hand.is_surrendered = True
        hand.is_stood = True
        hand.result = HandResult.SURRENDER
        hand.payout = refund
        hand.net_chips = - (hand.bet - refund)
        return refund

    def advance_player_hand_or_turn(self, player: Player) -> bool:
        """
        Advances to the next split hand if any remain unstood.
        Returns True if there is another hand to play, False if player is done.
        """
        while player.active_hand_index < len(player.hands):
            hand = player.hands[player.active_hand_index]
            if not hand.is_stood and not hand.is_busted and not hand.is_surrendered:
                return True
            player.active_hand_index += 1
        return False

    def play_dealer_turn(self) -> List[Card]:
        """
        Dealer reveals hole card and hits according to rules:
        - Dealer stands on 17 (including soft 17).
        Returns list of newly drawn cards during dealer turn.
        """
        # Reveal hole card
        for c in self.dealer.hand.cards:
            c.hidden = False

        drawn_cards: List[Card] = []

        while True:
            total, is_soft = self.dealer.hand.compute_values()
            if total > 17 or (total == 17 and (self.settings.dealer_stands_on_soft_17 or not is_soft)):
                break

            new_card = self.shoe.draw(hidden=False)
            self.dealer.hand.cards.append(new_card)
            drawn_cards.append(new_card)

        total, _ = self.dealer.hand.compute_values()
        if total > 21:
            self.dealer.hand.is_busted = True
        self.dealer.hand.is_stood = True

        return drawn_cards

    def resolve_payouts(self, active_players: List[Player]) -> List[Dict[str, Any]]:
        """
        Compares each active hand against dealer hand and awards payouts.
        Standard rules:
        - Blackjack: pays 3:2 (return bet + 1.5x bet) unless dealer also has blackjack (push).
        - Surrender: returned half bet (already applied).
        - Bust: loses bet.
        - Dealer bust: all non-busted hands win 1:1.
        - Dealer normal: compare values (higher wins 1:1, tie pushes).
        """
        dealer_total = self.dealer.hand.total_value
        dealer_busted = self.dealer.hand.is_busted
        dealer_bj = self.dealer.hand.is_blackjack

        round_summaries = []

        for p in active_players:
            player_summary = {
                "player_id": p.id,
                "player_name": p.name,
                "seat": p.seat,
                "hands": [],
                "total_net": 0
            }

            for hand in p.hands:
                hand_info = {
                    "hand_id": hand.id,
                    "bet": hand.bet,
                    "cards": [c.model_dump() for c in hand.cards],
                    "total": hand.total_value,
                    "is_doubled": hand.is_doubled,
                    "is_blackjack": hand.is_blackjack,
                    "is_busted": hand.is_busted,
                    "is_surrendered": hand.is_surrendered,
                }

                if hand.is_surrendered:
                    # Already handled in player_surrender
                    pass
                elif hand.is_busted:
                    hand.result = HandResult.BUST
                    hand.payout = 0
                    hand.net_chips = -hand.bet
                elif hand.is_blackjack:
                    if dealer_bj:
                        hand.result = HandResult.PUSH
                        hand.payout = hand.bet
                        hand.net_chips = 0
                        p.chips += hand.payout
                    else:
                        hand.result = HandResult.BLACKJACK
                        # 3:2 blackjack payout
                        payout_profit = int(hand.bet * self.settings.blackjack_payout_multiplier)
                        hand.payout = hand.bet + payout_profit
                        hand.net_chips = payout_profit
                        p.chips += hand.payout
                elif dealer_bj:
                    # Player did not have blackjack, dealer did
                    hand.result = HandResult.LOSE
                    hand.payout = 0
                    hand.net_chips = -hand.bet
                elif dealer_busted:
                    # Dealer bust, player wins 1:1
                    hand.result = HandResult.WIN
                    hand.payout = hand.bet * 2
                    hand.net_chips = hand.bet
                    p.chips += hand.payout
                else:
                    player_total = hand.total_value
                    if player_total > dealer_total:
                        hand.result = HandResult.WIN
                        hand.payout = hand.bet * 2
                        hand.net_chips = hand.bet
                        p.chips += hand.payout
                    elif player_total < dealer_total:
                        hand.result = HandResult.LOSE
                        hand.payout = 0
                        hand.net_chips = -hand.bet
                    else:
                        hand.result = HandResult.PUSH
                        hand.payout = hand.bet
                        hand.net_chips = 0
                        p.chips += hand.payout

                hand_info["result"] = hand.result.value
                hand_info["payout"] = hand.payout
                hand_info["net_chips"] = hand.net_chips
                player_summary["hands"].append(hand_info)
                player_summary["total_net"] += hand.net_chips

            player_summary["chips_after"] = p.chips
            round_summaries.append(player_summary)

        # Save to hand history
        history_entry = {
            "round_number": self.round_number,
            "dealer": {
                "cards": [c.model_dump() for c in self.dealer.hand.cards],
                "total": dealer_total,
                "is_busted": dealer_busted,
                "is_blackjack": dealer_bj
            },
            "players": round_summaries
        }
        self.hand_history.append(history_entry)
        if len(self.hand_history) > 30:
            self.hand_history.pop(0)

        return round_summaries
