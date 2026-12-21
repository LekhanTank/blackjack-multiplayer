import pytest
from backend.models import Card, Hand, Player, RoomSettings, HandResult
from backend.game_engine import BlackjackEngine, Shoe


def test_hand_value_calculations():
    # Simple cards
    h1 = Hand(id="1", cards=[
        Card(id="c1", suit="H", rank="10", value=10),
        Card(id="c2", suit="S", rank="7", value=7)
    ])
    assert h1.total_value == 17
    assert not h1.is_soft

    # Soft Ace
    h2 = Hand(id="2", cards=[
        Card(id="c1", suit="H", rank="A", value=11),
        Card(id="c2", suit="D", rank="6", value=6)
    ])
    assert h2.total_value == 17
    assert h2.is_soft

    # Multiple Aces
    h3 = Hand(id="3", cards=[
        Card(id="c1", suit="H", rank="A", value=11),
        Card(id="c2", suit="D", rank="A", value=11),
        Card(id="c3", suit="S", rank="9", value=9)
    ])
    assert h3.total_value == 21
    assert h3.is_soft  # One Ace counts as 11, one counts as 1

    # Busting Ace turns hard
    h4 = Hand(id="4", cards=[
        Card(id="c1", suit="H", rank="A", value=11),
        Card(id="c2", suit="D", rank="8", value=8),
        Card(id="c3", suit="S", rank="5", value=5)
    ])
    # A(1) + 8 + 5 = 14
    assert h4.total_value == 14
    assert not h4.is_soft


def test_natural_blackjack():
    engine = BlackjackEngine()
    bj_hand = Hand(id="bj", cards=[
        Card(id="c1", suit="S", rank="A", value=11),
        Card(id="c2", suit="H", rank="K", value=10)
    ])
    assert engine.is_natural_blackjack(bj_hand)

    not_bj = Hand(id="nbj", cards=[
        Card(id="c1", suit="S", rank="10", value=10),
        Card(id="c2", suit="H", rank="6", value=6),
        Card(id="c3", suit="D", rank="5", value=5)
    ])
    assert not engine.is_natural_blackjack(not_bj)


def test_split_eligibility():
    h_pair = Hand(id="p", cards=[
        Card(id="c1", suit="H", rank="8", value=8),
        Card(id="c2", suit="D", rank="8", value=8)
    ])
    assert h_pair.can_split

    h_tens = Hand(id="t", cards=[
        Card(id="c1", suit="H", rank="K", value=10),
        Card(id="c2", suit="D", rank="Q", value=10)
    ])
    assert h_tens.can_split

    h_diff = Hand(id="d", cards=[
        Card(id="c1", suit="H", rank="8", value=8),
        Card(id="c2", suit="D", rank="9", value=9)
    ])
    assert not h_diff.can_split


def test_double_down():
    engine = BlackjackEngine()
    player = Player(id="p1", name="Alice", seat=0, chips=1000, current_bet=100)
    hand = Hand(id="h1", bet=100, cards=[
        Card(id="c1", suit="H", rank="5", value=5),
        Card(id="c2", suit="D", rank="6", value=6)
    ])
    player.hands.append(hand)

    # Initial chips after bet = 900
    player.chips = 900
    card, is_busted, is_21 = engine.player_double(player)

    assert player.chips == 800  # Additional 100 deducted
    assert hand.bet == 200
    assert hand.is_doubled
    assert hand.is_stood
    assert len(hand.cards) == 3


def test_split_execution():
    engine = BlackjackEngine()
    player = Player(id="p1", name="Bob", seat=0, chips=900, current_bet=100)
    hand = Hand(id="h1", bet=100, cards=[
        Card(id="c1", suit="H", rank="8", value=8),
        Card(id="c2", suit="D", rank="8", value=8)
    ])
    player.hands.append(hand)

    h1, h2 = engine.player_split(player)

    assert player.chips == 800  # 100 deducted for 2nd hand
    assert len(player.hands) == 2
    assert len(h1.cards) == 2
    assert len(h2.cards) == 2
    assert h1.bet == 100
    assert h2.bet == 100
    assert h1.is_split_hand
    assert h2.is_split_hand


def test_surrender():
    engine = BlackjackEngine()
    player = Player(id="p1", name="Charlie", seat=0, chips=900, current_bet=100)
    hand = Hand(id="h1", bet=100, cards=[
        Card(id="c1", suit="H", rank="10", value=10),
        Card(id="c2", suit="D", rank="6", value=6)
    ])
    player.hands.append(hand)

    refund = engine.player_surrender(player)
    assert refund == 50
    assert player.chips == 950
    assert hand.is_surrendered
    assert hand.is_stood
    assert hand.result == HandResult.SURRENDER


def test_dealer_soft_17_stand():
    engine = BlackjackEngine()
    # Force dealer hand to soft 17 (A + 6)
    engine.dealer.hand = Hand(id="d", cards=[
        Card(id="c1", suit="H", rank="A", value=11, hidden=False),
        Card(id="c2", suit="S", rank="6", value=6, hidden=True)
    ])

    drawn = engine.play_dealer_turn()
    # Dealer must stand on soft 17, so 0 additional cards drawn
    assert len(drawn) == 0
    assert engine.dealer.hand.total_value == 17
    assert not engine.dealer.hand.cards[1].hidden


def test_payout_calculations():
    engine = BlackjackEngine()
    # Dealer stands on 18
    engine.dealer.hand = Hand(id="d", cards=[
        Card(id="c1", suit="H", rank="10", value=10),
        Card(id="c2", suit="S", rank="8", value=8)
    ])

    # Player 1: 19 (Win)
    p1 = Player(id="p1", name="P1", seat=0, chips=900, current_bet=100)
    p1.hands = [Hand(id="h1", bet=100, cards=[
        Card(id="c1", suit="H", rank="10", value=10),
        Card(id="c2", suit="S", rank="9", value=9)
    ])]

    # Player 2: 18 (Push)
    p2 = Player(id="p2", name="P2", seat=1, chips=900, current_bet=100)
    p2.hands = [Hand(id="h2", bet=100, cards=[
        Card(id="c1", suit="H", rank="10", value=10),
        Card(id="c2", suit="S", rank="8", value=8)
    ])]

    # Player 3: 17 (Lose)
    p3 = Player(id="p3", name="P3", seat=2, chips=900, current_bet=100)
    p3.hands = [Hand(id="h3", bet=100, cards=[
        Card(id="c1", suit="H", rank="10", value=10),
        Card(id="c2", suit="S", rank="7", value=7)
    ])]

    # Player 4: Natural Blackjack (3:2 = 150 profit + 100 bet = 250 payout)
    p4 = Player(id="p4", name="P4", seat=3, chips=900, current_bet=100)
    h4 = Hand(id="h4", bet=100, is_blackjack=True, is_stood=True, cards=[
        Card(id="c1", suit="H", rank="A", value=11),
        Card(id="c2", suit="S", rank="K", value=10)
    ])
    p4.hands = [h4]

    summaries = engine.resolve_payouts([p1, p2, p3, p4])

    assert p1.hands[0].result == HandResult.WIN
    assert p1.chips == 1100  # 900 + 200 payout (+100 net)

    assert p2.hands[0].result == HandResult.PUSH
    assert p2.chips == 1000  # 900 + 100 payout (0 net)

    assert p3.hands[0].result == HandResult.LOSE
    assert p3.chips == 900   # 0 payout (-100 net)

    assert p4.hands[0].result == HandResult.BLACKJACK
    assert p4.chips == 1150  # 900 + 250 payout (+150 net: 3 to 2)


def test_shoe_shuffle_and_cut_card():
    shoe = Shoe(deck_count=4)
    assert len(shoe.cards) == 4 * 52
    assert not shoe.cut_card_reached

    # Draw until cut card is reached
    drawn_count = 0
    while not shoe.cut_card_reached:
        shoe.draw()
        drawn_count += 1

    assert shoe.cut_card_reached
    assert shoe.remaining <= shoe.cut_card_index


def test_blackjack_push_and_double_bust():
    engine = BlackjackEngine()
    engine.dealer.hand = Hand(
        id="d",
        is_blackjack=True,
        cards=[
            Card(id="d1", suit="S", rank="A", value=11),
            Card(id="d2", suit="H", rank="K", value=10),
        ],
    )
    p1 = Player(id="p1", name="Alice", seat=0, chips=900, current_bet=100)
    p1.hands = [
        Hand(
            id="h1",
            bet=100,
            is_blackjack=True,
            is_stood=True,
            cards=[
                Card(id="c1", suit="D", rank="A", value=11),
                Card(id="c2", suit="C", rank="Q", value=10),
            ],
        )
    ]
    engine.resolve_payouts([p1])
    assert p1.hands[0].result == HandResult.PUSH
    assert p1.chips == 1000


def test_split_aces_auto_stand():
    engine = BlackjackEngine()
    player = Player(id="p1", name="Ace", seat=0, chips=900, current_bet=100)
    player.hands = [
        Hand(
            id="h1",
            bet=100,
            cards=[
                Card(id="c1", suit="S", rank="A", value=11),
                Card(id="c2", suit="H", rank="A", value=11),
            ],
        )
    ]
    h1, h2 = engine.player_split(player)
    assert h1.is_stood and h2.is_stood
    assert not engine.advance_player_hand_or_turn(player)


def test_room_prevents_double_bet_and_mid_round_reset():
    import asyncio
    from backend.room_manager import Room
    from backend.models import GamePhase

    async def scenario():
        room = Room("TEST01", "Alice")
        p1 = Player(id="p1", name="Alice", seat=0, chips=1000, is_host=True, is_connected=True)
        p2 = Player(id="p2", name="Bob", seat=1, chips=1000, is_connected=True)
        room.players = {"p1": p1, "p2": p2}
        room.host_player_id = "p1"
        room.phase = GamePhase.BETTING

        assert await room.place_bet("p1", 100) is True
        assert p1.chips == 900 and p1.current_bet == 100
        # Attempting a second bet in the same betting round must be rejected.
        assert await room.place_bet("p1", 200) is False
        assert p1.chips == 900 and p1.current_bet == 100

        room.phase = GamePhase.PLAYER_TURNS
        assert await room.reset_chip_balances("p1") is False
        assert p1.chips == 900 and p1.current_bet == 100

        # Dealer hole card must be visible as soon as dealer has natural blackjack during DEALING.
        room.phase = GamePhase.DEALING
        room.engine.dealer.hand = Hand(
            id="d_bj",
            is_blackjack=True,
            cards=[
                Card(id="da", suit="S", rank="A", value=11, hidden=False),
                Card(id="dk", suit="H", rank="K", value=10, hidden=False),
            ],
        )
        state = room.get_table_state()
        assert state["dealer"]["cards"][1]["hidden"] is False
        assert state["dealer"]["cards"][1]["rank"] == "K"

    asyncio.run(scenario())


def test_room_cancel_timer_skips_current_task():
    import asyncio
    from backend.room_manager import Room

    async def scenario():
        room = Room("TIMER1", "Alice")

        async def self_cancelling():
            room.cancel_timer()
            return "finished"

        task = asyncio.create_task(self_cancelling())
        room.timer_task = task
        result = await task
        assert result == "finished"
        assert room.timer_task is None

    asyncio.run(scenario())


def test_room_kick_adjusts_turn_order():
    import asyncio
    from backend.room_manager import Room
    from backend.models import GamePhase

    async def scenario():
        room = Room("KICK01", "Alice")
        p1 = Player(id="p1", name="Alice", seat=0, is_host=True, is_connected=True, current_bet=50)
        p2 = Player(id="p2", name="Bob", seat=1, is_connected=True, current_bet=50)
        p3 = Player(id="p3", name="Cara", seat=2, is_connected=True, current_bet=50)
        p3.hands = [Hand(id="h3", bet=50, cards=[Card(id="c1", suit="S", rank="8", value=8), Card(id="c2", suit="H", rank="7", value=7)])]
        room.players = {"p1": p1, "p2": p2, "p3": p3}
        room.host_player_id = "p1"
        room.phase = GamePhase.PLAYER_TURNS
        room.turn_order = ["p1", "p2", "p3"]
        room.turn_order_index = 1
        room.active_turn_player_id = "p2"

        assert await room.kick_player("p1", "p2") is True
        assert room.turn_order == ["p1", "p3"]
        assert room.active_turn_player_id == "p3"
        room.cancel_timer()

    asyncio.run(scenario())
