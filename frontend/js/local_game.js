// Client-side single-player Blackjack session implementing the same interface as TableSocket.
// Used on static hosts (e.g. GitHub Pages) or when selecting Solo mode in the lobby.

const SUITS = ["S", "H", "D", "C"];
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const SUIT_SYMBOLS = { S: "♠", H: "♥", D: "♦", C: "♣" };

function cardValue(rank) {
  if (rank === "A") return 11;
  if (rank === "K" || rank === "Q" || rank === "J" || rank === "10") return 10;
  return parseInt(rank, 10);
}

function computeHandValues(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.hidden) continue;
    if (c.rank === "A") {
      aces++;
      total += 11;
    } else if (c.rank === "K" || c.rank === "Q" || c.rank === "J" || c.rank === "10") {
      total += 10;
    } else {
      total += parseInt(c.rank, 10);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, isSoft: aces > 0 && total <= 21 };
}

function isNaturalBlackjack(cards) {
  if (cards.length !== 2) return false;
  const { total } = computeHandValues(cards);
  if (total !== 21) return false;
  const ranks = new Set(cards.map((c) => c.rank));
  return ranks.has("A") && ["10", "J", "Q", "K"].some((r) => ranks.has(r));
}

function canSplitHand(hand) {
  if (!hand || hand.cards.length !== 2 || hand.is_doubled || hand.is_surrendered || hand.is_stood || hand.is_busted) {
    return false;
  }
  const [c1, c2] = hand.cards;
  return c1.rank === c2.rank || cardValue(c1.rank) === cardValue(c2.rank);
}

class Shoe {
  constructor(deckCount = 6) {
    this.deckCount = deckCount;
    this.cards = [];
    this.cutCardIndex = 0;
    this.cutCardReached = false;
    this.resetAndShuffle();
  }

  resetAndShuffle() {
    this.cards = [];
    let seq = 0;
    for (let d = 0; d < this.deckCount; d++) {
      for (const suit of SUITS) {
        for (const rank of RANKS) {
          this.cards.push({
            id: `local_${seq++}`,
            suit,
            rank,
            value: cardValue(rank),
            hidden: false
          });
        }
      }
    }
    for (let i = this.cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
    }
    const ratio = 0.2 + Math.random() * 0.08;
    this.cutCardIndex = Math.floor(this.cards.length * ratio);
    this.cutCardReached = false;
  }

  draw(hidden = false) {
    if (this.cards.length === 0) this.resetAndShuffle();
    const card = this.cards.pop();
    card.hidden = hidden;
    if (this.cards.length <= this.cutCardIndex) {
      this.cutCardReached = true;
    }
    return card;
  }

  get remaining() {
    return this.cards.length;
  }
}

export class LocalTableSession {
  constructor(playerId, playerName, deckCount = 6, callbacks = {}) {
    this.isLocal = true;
    this.roomCode = "SOLO";
    this.playerId = playerId;
    this.playerName = playerName || "Player";
    this.callbacks = callbacks;

    this.settings = {
      deck_count: [4, 6, 8].includes(deckCount) ? deckCount : 6,
      turn_timeout_seconds: 30,
      betting_timeout_seconds: 30,
      min_bet: 10,
      max_bet: 500,
      dealer_stands_on_soft_17: true,
      blackjack_payout_multiplier: 1.5
    };

    this.shoe = new Shoe(this.settings.deck_count);
    this.phase = "BETTING";
    this.roundNumber = 0;
    this.activeTurnPlayerId = null;
    this.timeRemaining = 0;
    this.timerId = null;
    this.pendingTimers = [];
    this.lastActionText = "Place your bet to deal.";
    this.roundResults = null;
    this.history = [];
    this.closed = false;

    this.player = {
      id: this.playerId,
      name: this.playerName,
      seat: 3, // Center seat in solo mode
      chips: 1000,
      current_bet: 0,
      hands: [],
      active_hand_index: 0,
      is_ready: false,
      is_connected: true,
      is_host: true
    };

    this.dealer = {
      cards: [],
      is_busted: false,
      is_blackjack: false,
      is_stood: false
    };
  }

  connect() {
    this.callbacks.onConnect?.();
    this.emitState();
    this.emitSystemMessage("Solo mode: playing locally against the dealer.");
  }

  disconnect() {
    this.closed = true;
    this.clearTimers();
  }

  getHistory() {
    return this.history;
  }

  clearTimers() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.pendingTimers.forEach(clearTimeout);
    this.pendingTimers = [];
    this.timeRemaining = 0;
  }

  schedule(fn, ms) {
    const id = setTimeout(() => {
      this.pendingTimers = this.pendingTimers.filter((t) => t !== id);
      if (!this.closed) fn();
    }, ms);
    this.pendingTimers.push(id);
  }

  emitSystemMessage(text) {
    this.callbacks.onChatMessage?.({
      id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender_id: "system",
      sender_name: "House",
      text,
      timestamp: Date.now() / 1000,
      is_system: true
    });
  }

  emitState() {
    if (this.closed) return;
    const hideHole =
      this.phase !== "DEALER_TURN" &&
      this.phase !== "ROUND_RESULT" &&
      !this.dealer.is_blackjack;

    const dealerCards = this.dealer.cards.map((c, idx) => {
      if (idx === 1 && hideHole && this.phase !== "LOBBY") {
        return { ...c, hidden: true, rank: "?", suit: "?", value: 0 };
      }
      return { ...c };
    });

    const computed = computeHandValues(this.dealer.cards);
    const dealerTotal =
      this.dealer.cards.length === 0
        ? 0
        : hideHole
          ? this.dealer.cards[0].value
          : computed.total;

    this.callbacks.onTableState?.({
      room_code: this.roomCode,
      phase: this.phase,
      round_number: this.roundNumber,
      players: [JSON.parse(JSON.stringify(this.player))],
      dealer: {
        cards: dealerCards,
        total_value: dealerTotal,
        is_soft: hideHole ? false : computed.isSoft,
        is_busted: this.dealer.is_busted,
        is_blackjack: this.dealer.is_blackjack
      },
      active_turn_player_id: this.activeTurnPlayerId,
      time_remaining: this.timeRemaining,
      cards_remaining_in_shoe: this.shoe.remaining,
      cut_card_reached: this.shoe.cutCardReached,
      settings: { ...this.settings },
      last_action_text: this.lastActionText,
      round_results: this.roundResults,
      host_player_id: this.playerId,
      history_count: this.history.length
    });
  }

  makeHand(cards = [], bet = 0, isSplit = false) {
    return {
      id: `h_${this.roundNumber}_${Math.random().toString(36).slice(2, 7)}`,
      cards,
      bet,
      is_doubled: false,
      is_surrendered: false,
      is_stood: false,
      is_busted: false,
      is_blackjack: false,
      is_split_hand: isSplit,
      result: "PLAYING",
      payout: 0,
      net_chips: 0
    };
  }

  startBettingPhase() {
    this.clearTimers();
    this.phase = "BETTING";
    this.roundResults = null;
    this.activeTurnPlayerId = null;
    this.dealer = { cards: [], is_busted: false, is_blackjack: false, is_stood: false };
    this.player.hands = [];
    this.player.active_hand_index = 0;
    this.player.current_bet = 0;
    this.player.is_ready = false;
    this.lastActionText = "Place your bet to deal.";
    this.emitState();
  }

  placeBet(bet) {
    const amount = parseInt(bet, 10);
    if (this.phase !== "BETTING" || this.player.is_ready) return;
    if (Number.isNaN(amount) || amount < this.settings.min_bet || amount > this.settings.max_bet) return;
    if (amount > this.player.chips) return;

    this.player.chips -= amount;
    this.player.current_bet = amount;
    this.player.is_ready = true;
    this.phase = "DEALING";
    this.lastActionText = `Bet placed: $${amount}. Dealing...`;
    this.emitState();

    this.schedule(() => this.dealInitialCards(), 450);
  }

  dealInitialCards() {
    if (this.shoe.cutCardReached) {
      this.shoe.resetAndShuffle();
      this.emitSystemMessage("Cut card reached — shoe reshuffled.");
    }

    this.roundNumber++;
    this.dealer = {
      cards: [this.shoe.draw(false), this.shoe.draw(true)],
      is_busted: false,
      is_blackjack: false,
      is_stood: false
    };

    const hand = this.makeHand([this.shoe.draw(false), this.shoe.draw(false)], this.player.current_bet);
    this.player.hands = [hand];
    this.player.active_hand_index = 0;

    const dealerBj = isNaturalBlackjack(this.dealer.cards);
    const playerBj = isNaturalBlackjack(hand.cards);

    if (playerBj) {
      hand.is_blackjack = true;
      hand.is_stood = true;
    }

    if (dealerBj) {
      this.dealer.cards[1].hidden = false;
      this.dealer.is_blackjack = true;
      this.dealer.is_stood = true;
      this.lastActionText = "Dealer has Blackjack!";
      this.emitState();
      this.schedule(() => this.resolveRound(), 950);
      return;
    }

    if (playerBj) {
      this.lastActionText = "Blackjack!";
      this.emitState();
      this.schedule(() => this.resolveRound(), 950);
      return;
    }

    this.phase = "PLAYER_TURNS";
    this.activeTurnPlayerId = this.playerId;
    this.lastActionText = "Your turn.";
    this.emitState();
  }

  getActiveHand() {
    if (this.phase !== "PLAYER_TURNS") return null;
    const hand = this.player.hands[this.player.active_hand_index];
    if (!hand || hand.is_stood || hand.is_busted || hand.is_surrendered) return null;
    return hand;
  }

  advanceOrDealer() {
    while (this.player.active_hand_index < this.player.hands.length) {
      const h = this.player.hands[this.player.active_hand_index];
      if (!h.is_stood && !h.is_busted && !h.is_surrendered) {
        this.lastActionText =
          this.player.hands.length > 1 ? `Playing hand #${this.player.active_hand_index + 1}.` : "Your turn.";
        this.emitState();
        return;
      }
      this.player.active_hand_index++;
    }
    this.startDealerTurn();
  }

  hit() {
    const hand = this.getActiveHand();
    if (!hand) return;
    const card = this.shoe.draw(false);
    hand.cards.push(card);
    const { total } = computeHandValues(hand.cards);

    if (total > 21) {
      hand.is_busted = true;
      hand.is_stood = true;
      hand.result = "BUST";
      this.lastActionText = `Hit ${card.rank}${SUIT_SYMBOLS[card.suit]} — Bust (${total})`;
      this.emitState();
      this.schedule(() => this.advanceOrDealer(), 350);
      return;
    }
    if (total === 21) {
      hand.is_stood = true;
      this.lastActionText = `Hit ${card.rank}${SUIT_SYMBOLS[card.suit]} — 21!`;
      this.emitState();
      this.schedule(() => this.advanceOrDealer(), 350);
      return;
    }

    this.lastActionText = `Hit ${card.rank}${SUIT_SYMBOLS[card.suit]} (${total})`;
    this.emitState();
  }

  stand() {
    const hand = this.getActiveHand();
    if (!hand) return;
    hand.is_stood = true;
    const { total } = computeHandValues(hand.cards);
    this.lastActionText = `Stands at ${total}.`;
    this.advanceOrDealer();
  }

  double() {
    const hand = this.getActiveHand();
    if (!hand || hand.cards.length !== 2 || hand.is_doubled || this.player.chips < hand.bet) return;
    this.player.chips -= hand.bet;
    hand.bet *= 2;
    hand.is_doubled = true;

    const card = this.shoe.draw(false);
    hand.cards.push(card);
    const { total } = computeHandValues(hand.cards);
    if (total > 21) {
      hand.is_busted = true;
      hand.result = "BUST";
      this.lastActionText = `Doubled: ${card.rank}${SUIT_SYMBOLS[card.suit]} — Bust (${total})`;
    } else {
      this.lastActionText = `Doubled: ${card.rank}${SUIT_SYMBOLS[card.suit]} (${total})`;
    }
    hand.is_stood = true;
    this.emitState();
    this.schedule(() => this.advanceOrDealer(), 450);
  }

  split() {
    const hand = this.getActiveHand();
    if (!hand || !canSplitHand(hand) || this.player.hands.length >= 4 || this.player.chips < hand.bet) return;
    this.player.chips -= hand.bet;
    const [c1, c2] = hand.cards;

    hand.cards = [c1, this.shoe.draw(false)];
    hand.is_split_hand = true;
    const h2 = this.makeHand([c2, this.shoe.draw(false)], hand.bet, true);
    this.player.hands.splice(this.player.active_hand_index + 1, 0, h2);

    if (computeHandValues(hand.cards).total === 21) hand.is_stood = true;
    if (computeHandValues(h2.cards).total === 21) h2.is_stood = true;
    if (c1.rank === "A" && c2.rank === "A") {
      hand.is_stood = true;
      h2.is_stood = true;
    }

    this.lastActionText = "Split pair into two hands.";
    this.emitState();
    this.schedule(() => this.advanceOrDealer(), 350);
  }

  surrender() {
    const hand = this.getActiveHand();
    if (!hand || hand.cards.length !== 2 || hand.is_split_hand || hand.is_doubled) return;
    const refund = Math.floor(hand.bet / 2);
    this.player.chips += refund;
    hand.is_surrendered = true;
    hand.is_stood = true;
    hand.result = "SURRENDER";
    hand.payout = refund;
    hand.net_chips = -(hand.bet - refund);
    this.lastActionText = `Surrendered (refunded $${refund}).`;
    this.emitState();
    this.schedule(() => this.advanceOrDealer(), 350);
  }

  startDealerTurn() {
    this.phase = "DEALER_TURN";
    this.activeTurnPlayerId = null;
    this.dealer.cards.forEach((c) => {
      c.hidden = false;
    });

    const allLostOrSurrendered = this.player.hands.every((h) => h.is_busted || h.is_surrendered);
    if (allLostOrSurrendered) {
      const { total } = computeHandValues(this.dealer.cards);
      this.lastActionText = `Dealer reveals ${total}.`;
      this.emitState();
      this.schedule(() => this.resolveRound(), 700);
      return;
    }

    this.lastActionText = "Dealer's turn...";
    this.emitState();

    const stepDraw = () => {
      const { total, isSoft } = computeHandValues(this.dealer.cards);
      if (total > 17 || (total === 17 && (this.settings.dealer_stands_on_soft_17 || !isSoft))) {
        this.dealer.is_busted = total > 21;
        this.dealer.is_stood = true;
        this.lastActionText = total > 21 ? `Dealer busts (${total})!` : `Dealer stands at ${total}.`;
        this.emitState();
        this.schedule(() => this.resolveRound(), 700);
        return;
      }
      const next = this.shoe.draw(false);
      this.dealer.cards.push(next);
      this.lastActionText = `Dealer draws ${next.rank}${SUIT_SYMBOLS[next.suit]}`;
      this.emitState();
      this.schedule(stepDraw, 550);
    };

    this.schedule(stepDraw, 550);
  }

  resolveRound() {
    const dealerTotal = computeHandValues(this.dealer.cards).total;
    const dealerBusted = this.dealer.is_busted;
    const dealerBj = this.dealer.is_blackjack;

    let totalNet = 0;
    const handSummaries = this.player.hands.map((hand) => {
      if (hand.is_surrendered) {
        // Already refunded in surrender()
      } else if (hand.is_busted) {
        hand.result = "BUST";
        hand.payout = 0;
        hand.net_chips = -hand.bet;
      } else if (hand.is_blackjack) {
        if (dealerBj) {
          hand.result = "PUSH";
          hand.payout = hand.bet;
          hand.net_chips = 0;
        } else {
          const profit = Math.floor(hand.bet * this.settings.blackjack_payout_multiplier);
          hand.result = "BLACKJACK";
          hand.payout = hand.bet + profit;
          hand.net_chips = profit;
        }
        this.player.chips += hand.payout;
      } else if (dealerBj) {
        hand.result = "LOSE";
        hand.payout = 0;
        hand.net_chips = -hand.bet;
      } else if (dealerBusted) {
        hand.result = "WIN";
        hand.payout = hand.bet * 2;
        hand.net_chips = hand.bet;
        this.player.chips += hand.payout;
      } else {
        const playerTotal = computeHandValues(hand.cards).total;
        if (playerTotal > dealerTotal) {
          hand.result = "WIN";
          hand.payout = hand.bet * 2;
          hand.net_chips = hand.bet;
          this.player.chips += hand.payout;
        } else if (playerTotal < dealerTotal) {
          hand.result = "LOSE";
          hand.payout = 0;
          hand.net_chips = -hand.bet;
        } else {
          hand.result = "PUSH";
          hand.payout = hand.bet;
          hand.net_chips = 0;
          this.player.chips += hand.payout;
        }
      }

      totalNet += hand.net_chips;
      return {
        hand_id: hand.id,
        bet: hand.bet,
        cards: hand.cards.map((c) => ({ ...c })),
        total: computeHandValues(hand.cards).total,
        is_doubled: hand.is_doubled,
        is_blackjack: hand.is_blackjack,
        is_busted: hand.is_busted,
        is_surrendered: hand.is_surrendered,
        result: hand.result,
        payout: hand.payout,
        net_chips: hand.net_chips
      };
    });

    const summary = {
      player_id: this.playerId,
      player_name: this.player.name,
      seat: this.player.seat,
      hands: handSummaries,
      total_net: totalNet,
      chips_after: this.player.chips
    };

    this.roundResults = [summary];
    this.history.push({
      round_number: this.roundNumber,
      dealer: {
        cards: this.dealer.cards.map((c) => ({ ...c })),
        total: dealerTotal,
        is_busted: dealerBusted,
        is_blackjack: dealerBj
      },
      players: [summary]
    });
    if (this.history.length > 30) this.history.shift();

    this.phase = "ROUND_RESULT";
    this.timeRemaining = 5;
    this.emitState();

    this.timerId = setInterval(() => {
      if (this.closed) {
        this.clearTimers();
        return;
      }
      this.timeRemaining -= 1;
      this.callbacks.onTimerTick?.({ time_remaining: Math.max(0, this.timeRemaining) });
      if (this.timeRemaining <= 0) {
        this.startBettingPhase();
      }
    }, 1000);
  }

  sendChat(text) {
    this.callbacks.onChatMessage?.({
      id: `msg_${Date.now()}`,
      sender_id: this.playerId,
      sender_name: this.player.name,
      text,
      timestamp: Date.now() / 1000,
      is_system: false
    });
  }

  sendEmoji(emoji) {
    this.callbacks.onEmojiReaction?.({ player_id: this.playerId, emoji });
  }

  hostStart() {
    if (this.phase === "LOBBY" || this.phase === "ROUND_RESULT") {
      this.startBettingPhase();
    }
  }

  hostKick() {}

  hostResetChips() {
    if (["DEALING", "PLAYER_TURNS", "DEALER_TURN"].includes(this.phase)) {
      this.emitSystemMessage("Cannot reset chips during an active hand.");
      return;
    }
    this.player.chips = 1000;
    this.player.current_bet = 0;
    this.player.is_ready = false;
    this.emitSystemMessage("Chip balance reset to $1,000.");
    this.emitState();
  }

  hostSettings(deckCount, turnTimeout, bettingTimeout) {
    if ((this.phase === "LOBBY" || this.phase === "BETTING" || this.phase === "ROUND_RESULT") && [4, 6, 8].includes(deckCount)) {
      if (deckCount !== this.settings.deck_count) {
        this.settings.deck_count = deckCount;
        this.shoe = new Shoe(deckCount);
      }
    }
    if (turnTimeout >= 10 && turnTimeout <= 60) this.settings.turn_timeout_seconds = turnTimeout;
    if (bettingTimeout >= 5 && bettingTimeout <= 30) this.settings.betting_timeout_seconds = bettingTimeout;
    this.emitState();
  }
}
