// Table view renderer for dealer, 7 seats, on-felt betting circles, 3D chip stacks, and cards
import { sounds } from "./audio.js";

export class TableView {
  constructor(localPlayerId) {
    this.localPlayerId = localPlayerId;
    this.tableFelt = document.getElementById("table-felt");
    this.seatsContainer = document.getElementById("seats-container");
    this.dealerCardsContainer = document.getElementById("dealer-cards");
    this.dealerScoreBadge = document.getElementById("dealer-score-badge");
    this.announcementEl = document.getElementById("announcement-text");
    this.previousDealerCardCount = 0;
    this.previousPlayerCardCounts = {};
  }

  setLocalPlayerId(id) {
    this.localPlayerId = id;
  }

  setTheme(themeName) {
    const validThemes = ["emerald", "burgundy", "sapphire", "obsidian", "amethyst", "cognac"];
    if (validThemes.includes(themeName)) {
      validThemes.forEach((t) => this.tableFelt.classList.remove(`theme-${t}`));
      this.tableFelt.classList.add(`theme-${themeName}`);
    }
  }

  render(state) {
    this.renderAnnouncement(state.last_action_text);
    this.renderDealer(state.dealer, state.phase);
    this.renderSeats(state.players, state.active_turn_player_id, state.phase);
  }

  renderAnnouncement(text) {
    if (text) {
      this.announcementEl.textContent = text;
    }
  }

  renderDealer(dealer, phase) {
    const cards = dealer.cards || [];

    // Sound effect if cards were added
    if (cards.length > this.previousDealerCardCount) {
      sounds.playCardDeal();
    }
    this.previousDealerCardCount = cards.length;

    this.dealerCardsContainer.innerHTML = "";
    cards.forEach((card) => {
      const cardEl = this.createCardElement(card);
      this.dealerCardsContainer.appendChild(cardEl);
    });

    if (cards.length > 0 && phase !== "LOBBY") {
      this.dealerScoreBadge.classList.remove("hidden");
      if (dealer.is_blackjack) {
        this.dealerScoreBadge.textContent = "Blackjack!";
      } else if (dealer.is_busted) {
        this.dealerScoreBadge.textContent = `Bust (${dealer.total_value})`;
      } else {
        const softLabel = dealer.is_soft ? " (Soft)" : "";
        this.dealerScoreBadge.textContent = `${dealer.total_value}${softLabel}`;
      }
    } else {
      this.dealerScoreBadge.classList.add("hidden");
    }
  }

  renderSeats(players, activeTurnPlayerId, phase) {
    this.seatsContainer.innerHTML = "";
    const playersBySeat = {};
    players.forEach((p) => {
      playersBySeat[p.seat] = p;
    });

    // Render 7 fixed seat positions (Seat 0 to 6)
    for (let seatIndex = 0; seatIndex < 7; seatIndex++) {
      const player = playersBySeat[seatIndex];
      const slotEl = document.createElement("div");
      slotEl.className = "seat-slot";

      if (!player) {
        // Empty seat with permanent printed on-felt betting circle
        slotEl.innerHTML = `
          <!-- Dealt Cards Placeholder -->
          <div class="felt-cards-zone">
            <div class="card-outline-placeholder"></div>
          </div>

          <!-- On-Felt Betting Spot Circle -->
          <div class="felt-betting-spot empty-spot">
            <div class="bet-spot-circle">
              <span class="bet-spot-label">BET</span>
            </div>
          </div>

          <!-- Player Edge Pedestal (Unoccupied) -->
          <div class="seat-player-pedestal pedestal-empty">
            <div class="player-avatar-wrap">
              <div class="player-avatar avatar-empty">
                <span>+</span>
              </div>
            </div>
            <div class="player-name-label text-muted">Seat ${seatIndex + 1}</div>
            <div class="player-status-sub">Open</div>
          </div>
        `;
      } else {
        // Occupied seat
        slotEl.dataset.playerId = player.id;
        const isLocal = player.id === this.localPlayerId;
        const isActiveTurn = (phase === "PLAYER_TURNS" && player.id === activeTurnPlayerId);

        if (isActiveTurn) {
          slotEl.classList.add("seat-active-turn");
        }

        // Check card audio
        const totalCards = player.hands.reduce((sum, h) => sum + (h.cards ? h.cards.length : 0), 0);
        const prevCount = this.previousPlayerCardCounts[player.id] || 0;
        if (totalCards > prevCount) {
          sounds.playCardDeal();
        }
        this.previousPlayerCardCounts[player.id] = totalCards;

        // Player initial
        const initial = (player.name && player.name.length > 0) ? player.name[0].toUpperCase() : "P";

        // Generate On-Felt Betting Circle HTML with real 3D chip stacks
        const betSpotHtml = this.generateBettingSpotHtml(player);

        // Hands rendering
        let handsHtml = `<div class="player-hands-container">`;
        if (player.hands && player.hands.length > 0) {
          player.hands.forEach((hand, hIdx) => {
            const isSplitActive = (isActiveTurn && player.active_hand_index === hIdx && player.hands.length > 1);
            let statusTag = "";

            if (hand.result === "BLACKJACK") {
              statusTag = `<span class="hand-status-tag tag-bj">Blackjack!</span>`;
            } else if (hand.result === "WIN") {
              statusTag = `<span class="hand-status-tag tag-win">Win +$${hand.net_chips}</span>`;
            } else if (hand.result === "LOSE") {
              statusTag = `<span class="hand-status-tag tag-lose">Lose -$${hand.bet}</span>`;
            } else if (hand.result === "BUST") {
              statusTag = `<span class="hand-status-tag tag-bust">Bust</span>`;
            } else if (hand.result === "PUSH") {
              statusTag = `<span class="hand-status-tag tag-push">Push</span>`;
            } else if (hand.result === "SURRENDER") {
              statusTag = `<span class="hand-status-tag tag-surrender">Surrendered</span>`;
            } else if (hand.cards && hand.cards.length > 0) {
              const totalVal = this.computeHandTotal(hand.cards);
              statusTag = `<span class="hand-status-tag">${totalVal}</span>`;
            }

            handsHtml += `
              <div class="player-hand-item ${isSplitActive ? "active-split-hand" : ""}">
                <div class="cards-container">
                  ${(hand.cards || []).map((c) => this.getCardHtml(c)).join("")}
                </div>
                ${statusTag}
              </div>
            `;
          });
        } else {
          // Placeholder card area when waiting
          handsHtml += `<div class="card-outline-placeholder"></div>`;
        }
        handsHtml += `</div>`;

        slotEl.innerHTML = `
          <!-- Dealt Cards on the Felt -->
          <div class="felt-cards-zone">
            ${handsHtml}
          </div>

          <!-- On-Felt Betting Spot Circle with 3D Chips -->
          ${betSpotHtml}

          <!-- Player Pedestal at Table Edge -->
          <div class="seat-player-pedestal">
            <div class="player-avatar-wrap">
              <div class="player-avatar">
                ${initial}
                ${player.is_host ? '<span class="player-badge-host" title="Host">H</span>' : ""}
                ${isLocal ? '<span class="player-badge-you">YOU</span>' : ""}
              </div>
            </div>
            <div class="player-name-label">${this.escapeHtml(player.name)}</div>
            <div class="player-chips-pill">$${player.chips.toLocaleString()}</div>
          </div>
        `;
      }

      this.seatsContainer.appendChild(slotEl);
    }
  }

  generateBettingSpotHtml(player) {
    const bet = player.current_bet || 0;
    const isReady = player.is_ready;

    if (bet <= 0) {
      return `
        <div class="felt-betting-spot ${isReady ? 'ready' : ''}">
          <div class="bet-spot-circle">
            <span class="bet-spot-label">BET</span>
          </div>
        </div>
      `;
    }

    // Hand won check
    const hasWon = player.hands.some((h) => h.result === "WIN" || h.result === "BLACKJACK");

    // Build 3D chip stack
    const chips = this.computeChipDenominations(bet);
    let chipsLayersHtml = "";
    chips.forEach((c, idx) => {
      chipsLayersHtml += `<div class="stacked-chip ${c.cls}" style="--chip-idx: ${idx};"></div>`;
    });

    return `
      <div class="felt-betting-spot placed ${hasWon ? 'winner-spot' : ''}">
        <div class="bet-spot-circle occupied">
          <div class="felt-chip-stack ${hasWon ? 'chip-stack-winner' : ''}">
            ${chipsLayersHtml}
            <span class="chip-stack-amount">$${bet.toLocaleString()}</span>
          </div>
        </div>
      </div>
    `;
  }

  computeChipDenominations(amount) {
    const chips = [];
    let rem = amount;

    // Maximum 5 visual layers in stack to prevent excessive height
    while (rem >= 500 && chips.length < 5) {
      chips.push({ val: 500, cls: "chip-500" });
      rem -= 500;
    }
    while (rem >= 100 && chips.length < 5) {
      chips.push({ val: 100, cls: "chip-100" });
      rem -= 100;
    }
    while (rem >= 50 && chips.length < 5) {
      chips.push({ val: 50, cls: "chip-50" });
      rem -= 50;
    }
    while (rem >= 25 && chips.length < 5) {
      chips.push({ val: 25, cls: "chip-25" });
      rem -= 25;
    }
    while (rem >= 10 && chips.length < 5) {
      chips.push({ val: 10, cls: "chip-10" });
      rem -= 10;
    }
    if (chips.length === 0) {
      chips.push({ val: 10, cls: "chip-10" });
    }
    return chips;
  }

  createCardElement(card) {
    const template = document.createElement("template");
    template.innerHTML = this.getCardHtml(card).trim();
    return template.content.firstElementChild;
  }

  getCardHtml(card) {
    if (card.hidden) {
      return `<div class="card hidden-card"></div>`;
    }
    const isRed = card.suit === "H" || card.suit === "D";
    const suitSymbol = this.getSuitSymbol(card.suit);
    return `
      <div class="card ${isRed ? "red" : "black"}">
        <div class="card-corner top">
          <span class="card-rank">${card.rank}</span>
          <span class="card-suit">${suitSymbol}</span>
        </div>
        <div class="card-center">${suitSymbol}</div>
        <div class="card-corner bottom">
          <span class="card-rank">${card.rank}</span>
          <span class="card-suit">${suitSymbol}</span>
        </div>
      </div>
    `;
  }

  getSuitSymbol(suit) {
    const map = { S: "♠", H: "♥", D: "♦", C: "♣" };
    return map[suit] || suit;
  }

  computeHandTotal(cards) {
    let total = 0;
    let aces = 0;
    for (const c of cards) {
      if (c.hidden) continue;
      if (c.rank === "A") {
        aces++;
        total += 11;
      } else if (["K", "Q", "J", "10"].includes(c.rank)) {
        total += 10;
      } else {
        total += parseInt(c.rank, 10);
      }
    }
    while (total > 21 && aces > 0) {
      total -= 10;
      aces--;
    }
    return total;
  }

  escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }
}
