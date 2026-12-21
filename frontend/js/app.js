import { TableSocket } from "./socket.js";
import { LocalTableSession } from "./local_game.js";
import { TableView } from "./table_view.js";
import { ChatController } from "./chat.js";
import { sounds } from "./audio.js";

class BlackjackApp {
  constructor() {
    this.playerId = this.getOrCreatePlayerId();
    this.playerName = localStorage.getItem("bj_player_name") || "";
    this.roomCode = "";
    this.isHost = false;
    this.currentState = null;
    this.socket = null;
    this.reconnectTimer = null;
    this.resultsDismissedForRound = null;
    this.lastPhase = null;
    this.tableView = new TableView(this.playerId);
    this.chatController = null;

    this.pendingBet = 0;
    this.lastPlacedBet = 0;
    this.currentTheme = localStorage.getItem("bj_table_theme") || "emerald";

    this.cacheDom();
    this.bindEvents();
    this.setTableTheme(this.currentTheme, false);
    this.checkUrlParams();
    this.updateAudioButtonState();
  }

  getOrCreatePlayerId() {
    let id = sessionStorage.getItem("bj_player_id");
    if (!id) {
      id = crypto.randomUUID
        ? `p_${crypto.randomUUID().slice(0, 12)}`
        : `p_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
      sessionStorage.setItem("bj_player_id", id);
    }
    return id;
  }

  cacheDom() {
    // Screens
    this.lobbyScreen = document.getElementById("lobby-screen");
    this.gameView = document.getElementById("game-view");

    // Lobby
    this.tabSoloBtn = document.getElementById("tab-solo-btn");
    this.tabJoinBtn = document.getElementById("tab-join-btn");
    this.tabCreateBtn = document.getElementById("tab-create-btn");
    this.soloForm = document.getElementById("solo-form");
    this.joinForm = document.getElementById("join-form");
    this.createForm = document.getElementById("create-form");
    this.soloNameInput = document.getElementById("solo-name");
    this.soloDecksSelect = document.getElementById("solo-decks");
    this.joinNameInput = document.getElementById("join-name");
    this.joinCodeInput = document.getElementById("join-code");
    this.createNameInput = document.getElementById("create-name");
    this.createDecksSelect = document.getElementById("create-decks");

    // Top Bar
    this.navRoomCode = document.getElementById("nav-room-code");
    this.btnCopyLink = document.getElementById("btn-copy-link");
    this.navShoeCards = document.getElementById("nav-shoe-cards");
    this.navCutCard = document.getElementById("nav-cut-card");
    this.phaseBadge = document.getElementById("phase-badge");
    this.phaseTimerDisplay = document.getElementById("phase-timer-display");
    this.phaseTimerSec = document.getElementById("phase-timer-sec");
    this.btnSoundToggle = document.getElementById("btn-sound-toggle");
    this.btnThemeToggle = document.getElementById("btn-theme-toggle");
    this.btnHistory = document.getElementById("btn-history");
    this.btnHostSettings = document.getElementById("btn-host-settings");

    // Console Panels
    this.bettingControls = document.getElementById("betting-controls");
    this.playerActionControls = document.getElementById("player-action-controls");
    this.spectatorBanner = document.getElementById("spectator-banner");
    this.spectatorMsg = document.getElementById("spectator-msg");
    this.btnHostForceStart = document.getElementById("btn-host-force-start");
    this.turnTimerBar = document.getElementById("turn-timer-bar");
    this.turnTimerProgress = document.getElementById("turn-timer-progress");

    // Betting elements
    this.userChipBalance = document.getElementById("user-chip-balance");
    this.userCurrentBet = document.getElementById("user-current-bet");
    this.btnClearBet = document.getElementById("btn-clear-bet");
    this.btnDoubleBet = document.getElementById("btn-double-bet");
    this.btnRepeatBet = document.getElementById("btn-repeat-bet");
    this.btnConfirmBet = document.getElementById("btn-confirm-bet");

    // Action buttons
    this.actionTurnLabel = document.getElementById("action-turn-label");
    this.btnHit = document.getElementById("btn-hit");
    this.btnStand = document.getElementById("btn-stand");
    this.btnDouble = document.getElementById("btn-double");
    this.btnSplit = document.getElementById("btn-split");
    this.btnSurrender = document.getElementById("btn-surrender");

    // Modals
    this.themeModal = document.getElementById("theme-modal");
    this.btnCloseTheme = document.getElementById("btn-close-theme");
    this.themeOptions = document.querySelectorAll(".theme-option");

    this.historyModal = document.getElementById("history-modal");
    this.historyContent = document.getElementById("history-content");
    this.btnCloseHistory = document.getElementById("btn-close-history");

    this.hostModal = document.getElementById("host-modal");
    this.btnCloseHost = document.getElementById("btn-close-host");
    this.hostSettingsForm = document.getElementById("host-settings-form");
    this.hostDeckCount = document.getElementById("host-deck-count");
    this.hostTableTheme = document.getElementById("host-table-theme");
    this.hostTurnTimeout = document.getElementById("host-turn-timeout");
    this.hostBetTimeout = document.getElementById("host-bet-timeout");
    this.btnHostResetChips = document.getElementById("btn-host-reset-chips");
    this.hostPlayerList = document.getElementById("host-player-list");

    this.roundResultsModal = document.getElementById("round-results-modal");
    this.resultsTableSummary = document.getElementById("results-table-summary");
    this.resultsSecLeft = document.getElementById("results-sec-left");
    this.btnCloseResults = document.getElementById("btn-close-results");

    this.toast = document.getElementById("toast");
  }

  checkUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    if (roomParam) {
      this.joinCodeInput.value = roomParam.toUpperCase();
      this.tabJoinBtn.click();
    }
    if (this.playerName) {
      this.soloNameInput.value = this.playerName;
      this.joinNameInput.value = this.playerName;
      this.createNameInput.value = this.playerName;
    }
    if (!roomParam && window.location.hostname.endsWith("github.io")) {
      this.selectLobbyTab("solo");
    }
  }

  selectLobbyTab(tab) {
    const map = {
      solo: [this.tabSoloBtn, this.soloForm],
      join: [this.tabJoinBtn, this.joinForm],
      create: [this.tabCreateBtn, this.createForm]
    };
    Object.entries(map).forEach(([key, [btn, form]]) => {
      const active = key === tab;
      btn.classList.toggle("active", active);
      form.classList.toggle("active", active);
    });
  }

  bindEvents() {
    this.tabSoloBtn.addEventListener("click", () => this.selectLobbyTab("solo"));
    this.tabJoinBtn.addEventListener("click", () => this.selectLobbyTab("join"));
    this.tabCreateBtn.addEventListener("click", () => this.selectLobbyTab("create"));

    this.soloForm.addEventListener("submit", (e) => this.handleSoloSubmit(e));
    this.joinForm.addEventListener("submit", (e) => this.handleJoinSubmit(e));
    this.createForm.addEventListener("submit", (e) => this.handleCreateSubmit(e));

    // Copy link
    this.btnCopyLink.addEventListener("click", () => this.copyInviteLink());

    // Sound toggle
    this.btnSoundToggle.addEventListener("click", () => {
      const muted = sounds.toggleMute();
      this.updateAudioButtonState();
      this.showToast(muted ? "Sound Muted" : "Sound Enabled");
    });

    // Theme modal
    this.btnThemeToggle.addEventListener("click", () => this.openThemeModal());
    this.btnCloseTheme.addEventListener("click", () => this.themeModal.classList.add("hidden"));
    this.themeOptions.forEach((btn) => {
      btn.addEventListener("click", () => {
        const theme = btn.dataset.theme;
        this.setTableTheme(theme, true);
        this.themeModal.classList.add("hidden");
      });
    });

    // History modal
    this.btnHistory.addEventListener("click", () => this.openHistoryModal());
    this.btnCloseHistory.addEventListener("click", () => this.historyModal.classList.add("hidden"));

    // Host modal
    this.btnHostSettings.addEventListener("click", () => this.openHostModal());
    this.btnCloseHost.addEventListener("click", () => this.hostModal.classList.add("hidden"));
    this.hostSettingsForm.addEventListener("submit", (e) => this.handleSaveHostSettings(e));
    this.btnHostResetChips.addEventListener("click", () => {
      if (confirm("Reset all player chip balances back to $1,000?")) {
        this.socket.hostResetChips();
        this.hostModal.classList.add("hidden");
      }
    });

    // Force start round
    this.btnHostForceStart.addEventListener("click", () => {
      this.socket.hostStart();
    });

    // Results modal close
    this.btnCloseResults.addEventListener("click", () => {
      if (this.currentState) {
        this.resultsDismissedForRound = this.currentState.round_number;
      }
      this.roundResultsModal.classList.add("hidden");
    });

    // Chip selectors
    document.querySelectorAll(".chip-token").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = parseInt(btn.dataset.value, 10);
        this.addChipToBet(val);
      });
    });

    // Betting actions
    this.btnClearBet.addEventListener("click", () => {
      this.pendingBet = 0;
      this.updateBetDisplay();
    });
    this.btnDoubleBet.addEventListener("click", () => {
      const myPlayer = this.getLocalPlayer();
      if (!myPlayer || myPlayer.is_ready) return;
      const maxBet = this.currentState?.settings?.max_bet ?? 500;
      const minBet = this.currentState?.settings?.min_bet ?? 10;
      const target = this.pendingBet > 0 ? this.pendingBet * 2 : minBet * 2;
      this.pendingBet = Math.min(target, myPlayer.chips, maxBet);
      sounds.playChipClink();
      this.updateBetDisplay();
    });
    this.btnRepeatBet.addEventListener("click", () => {
      const myPlayer = this.getLocalPlayer();
      if (!myPlayer || myPlayer.is_ready || !this.lastPlacedBet) return;
      const maxBet = this.currentState?.settings?.max_bet ?? 500;
      this.pendingBet = Math.min(this.lastPlacedBet, myPlayer.chips, maxBet);
      sounds.playChipClink();
      this.updateBetDisplay();
    });
    this.btnConfirmBet.addEventListener("click", () => {
      const myPlayer = this.getLocalPlayer();
      if (!myPlayer || myPlayer.is_ready) return;
      const minBet = this.currentState?.settings?.min_bet ?? 10;
      if (this.pendingBet < minBet) {
        this.showToast(`Minimum bet is $${minBet}`);
        return;
      }
      this.socket.placeBet(this.pendingBet);
      this.lastPlacedBet = this.pendingBet;
      sounds.playChipClink();
    });

    // Gameplay actions
    this.btnHit.addEventListener("click", () => this.socket.hit());
    this.btnStand.addEventListener("click", () => this.socket.stand());
    this.btnDouble.addEventListener("click", () => this.socket.double());
    this.btnSplit.addEventListener("click", () => this.socket.split());
    this.btnSurrender.addEventListener("click", () => this.socket.surrender());
  }

  updateAudioButtonState() {
    this.btnSoundToggle.textContent = sounds.isMuted ? "Off" : "On";
    this.btnSoundToggle.style.fontSize = "11px";
  }

  showToast(msg) {
    this.toast.textContent = msg;
    this.toast.classList.remove("hidden");
    clearTimeout(this.toastTimeout);
    this.toastTimeout = setTimeout(() => {
      this.toast.classList.add("hidden");
    }, 2500);
  }

  copyInviteLink() {
    const url = `${window.location.origin}/?room=${this.roomCode}`;
    navigator.clipboard.writeText(url).then(() => {
      this.showToast("Invite link copied to clipboard!");
    }).catch(() => {
      this.showToast(`Share Code: ${this.roomCode}`);
    });
  }

  // --- JOIN & CREATE HANDLERS ---

  async handleCreateSubmit(e) {
    e.preventDefault();
    const name = this.createNameInput.value.trim() || "Host";
    const decks = parseInt(this.createDecksSelect.value, 10) || 6;

    this.playerName = name;
    localStorage.setItem("bj_player_name", name);

    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host_name: name, deck_count: decks })
      });
      if (!res.ok) throw new Error("Multiplayer server unavailable here. Switch to Play Solo, or run python run.py locally.");
      const data = await res.json();
      if (data.room_code) {
        this.enterRoom(data.room_code);
      }
    } catch (err) {
      alert("Failed to create room: " + err.message);
    }
  }

  async handleJoinSubmit(e) {
    e.preventDefault();
    const name = this.joinNameInput.value.trim() || "Player";
    const code = this.joinCodeInput.value.trim().toUpperCase();

    if (!code) {
      alert("Please enter a room code.");
      return;
    }

    this.playerName = name;
    localStorage.setItem("bj_player_name", name);

    try {
      const res = await fetch(`/api/rooms/${code}`);
      if (!res.ok) {
        alert("Table not found. Please check room code.");
        return;
      }
      const roomInfo = await res.json();
      if (roomInfo.player_count >= 7) {
        alert("Table is currently full (maximum 7 players).");
        return;
      }
      this.enterRoom(code);
    } catch (err) {
      alert("Could not connect to table: " + err.message);
    }
  }

  handleSoloSubmit(e) {
    e.preventDefault();
    const name = this.soloNameInput.value.trim() || "Player";
    const decks = parseInt(this.soloDecksSelect.value, 10) || 6;
    this.playerName = name;
    localStorage.setItem("bj_player_name", name);
    this.enterSoloMode(decks);
  }

  enterSoloMode(deckCount) {
    this.roomCode = "SOLO";
    this.navRoomCode.textContent = "SOLO";
    this.btnCopyLink.classList.add("hidden");
    this.lobbyScreen.classList.add("hidden");
    this.gameView.classList.remove("hidden");

    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.socket) this.socket.disconnect();

    this.socket = new LocalTableSession(this.playerId, this.playerName, deckCount, {
      onTableState: (state) => this.handleStateUpdate(state),
      onTimerTick: (data) => this.handleTimerTick(data.time_remaining),
      onChatMessage: (msg) => this.chatController?.addMessage(msg),
      onEmojiReaction: (data) => this.chatController?.triggerEmoji(data.player_id, data.emoji)
    });

    if (!this.chatController) {
      this.chatController = new ChatController(this.socket);
    } else {
      this.chatController.setSocket(this.socket);
    }
    this.socket.connect();
  }

  enterRoom(roomCode) {
    this.btnCopyLink.classList.remove("hidden");
    this.roomCode = roomCode.toUpperCase();
    this.navRoomCode.textContent = this.roomCode;
    window.history.replaceState({}, "", `/?room=${this.roomCode}`);

    this.lobbyScreen.classList.add("hidden");
    this.gameView.classList.remove("hidden");

    this.initWebSocket();
  }

  initWebSocket() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;

    if (this.socket) {
      this.socket.disconnect();
    }

    this.socket = new TableSocket(this.roomCode, this.playerId, this.playerName, {
      onTableState: (state) => {
        this.handleStateUpdate(state);
      },
      onTimerTick: (data) => {
        this.handleTimerTick(data.time_remaining);
      },
      onChatMessage: (msg) => {
        this.chatController?.addMessage(msg);
      },
      onEmojiReaction: (data) => {
        this.chatController?.triggerEmoji(data.player_id, data.emoji);
      },
      onKicked: (msg) => {
        alert(msg || "You were removed from the table.");
        window.location.href = "/";
      },
      onError: (err) => {
        console.error("Socket error", err);
      },
      onDisconnect: () => {
        this.showToast("Connection lost. Reconnecting...");
        this.reconnectTimer = setTimeout(() => this.initWebSocket(), 2000);
      }
    });

    // Reuse ChatController across reconnects so DOM listeners are only bound once.
    if (!this.chatController) {
      this.chatController = new ChatController(this.socket);
    } else {
      this.chatController.setSocket(this.socket);
    }
    this.socket.connect();
  }

  // --- STATE DISPATCHING ---

  handleStateUpdate(state) {
    const prevPhase = this.lastPhase;
    this.lastPhase = state.phase;
    this.currentState = state;
    this.isHost = (state.host_player_id === this.playerId);

    if (state.phase === "BETTING" && prevPhase !== "BETTING") {
      this.pendingBet = 0;
      this.resultsDismissedForRound = null;
    }

    this.phaseBadge.textContent = state.phase.replace("_", " ");
    this.navShoeCards.textContent = `${state.cards_remaining_in_shoe} cards`;
    this.navCutCard.classList.toggle("hidden", !state.cut_card_reached);
    this.btnHostSettings.classList.toggle("hidden", !this.isHost);

    if (["BETTING", "PLAYER_TURNS", "ROUND_RESULT"].includes(state.phase) && state.time_remaining > 0) {
      this.phaseTimerSec.textContent = state.time_remaining;
      this.phaseTimerDisplay.classList.remove("hidden");
    } else {
      this.phaseTimerDisplay.classList.add("hidden");
    }

    this.tableView.render(state);
    this.updateControlsForPhase(state);

    if (state.phase === "ROUND_RESULT" && state.round_results) {
      if (this.resultsDismissedForRound !== state.round_number) {
        this.showRoundResults(state.round_results);
      }
    } else {
      this.roundResultsModal.classList.add("hidden");
    }
  }

  handleTimerTick(seconds) {
    this.phaseTimerSec.textContent = seconds;
    this.phaseTimerDisplay.classList.remove("hidden");

    if (this.currentState?.phase === "ROUND_RESULT") {
      this.resultsSecLeft.textContent = seconds;
    }

    if (this.currentState?.phase === "PLAYER_TURNS" && this.currentState.active_turn_player_id === this.playerId) {
      const total = this.currentState.settings?.turn_timeout_seconds || 20;
      const pct = Math.max(0, Math.min(100, (seconds / total) * 100));
      this.turnTimerProgress.style.width = `${pct}%`;
    }

    if (seconds <= 3 && seconds > 0) {
      sounds.playTimerTick();
    }
  }

  updateControlsForPhase(state) {
    const myPlayer = this.getLocalPlayer();
    const isMyTurn = (state.phase === "PLAYER_TURNS" && state.active_turn_player_id === this.playerId);

    // Turn progress bar
    if (isMyTurn) {
      this.turnTimerBar.classList.remove("hidden");
    } else {
      this.turnTimerBar.classList.add("hidden");
    }

    // BETTING PHASE
    if (state.phase === "BETTING") {
      this.playerActionControls.classList.add("hidden");
      this.spectatorBanner.classList.add("hidden");

      if (myPlayer) {
        this.bettingControls.classList.remove("hidden");
        this.userChipBalance.textContent = `$${myPlayer.chips.toLocaleString()}`;

        if (myPlayer.is_ready) {
          this.btnConfirmBet.disabled = true;
          this.btnConfirmBet.textContent = "Bet placed";
          this.pendingBet = myPlayer.current_bet;
        } else {
          const minBet = state.settings?.min_bet ?? 10;
          this.btnConfirmBet.disabled = myPlayer.chips < minBet;
          this.btnConfirmBet.textContent = myPlayer.chips < minBet ? "Out of chips" : "Deal / Ready";
          this.pendingBet = Math.min(this.pendingBet, myPlayer.chips, state.settings?.max_bet ?? 500);
        }
        this.updateBetDisplay();
      } else {
        this.bettingControls.classList.add("hidden");
        this.spectatorBanner.classList.remove("hidden");
        this.spectatorMsg.textContent = "Table is full or observing round.";
      }
      return;
    }

    // PLAYER TURNS PHASE
    if (state.phase === "PLAYER_TURNS") {
      this.bettingControls.classList.add("hidden");

      if (isMyTurn && myPlayer && myPlayer.hands.length > 0) {
        this.spectatorBanner.classList.add("hidden");
        this.playerActionControls.classList.remove("hidden");

        const activeHand = myPlayer.hands[myPlayer.active_hand_index];
        const canDouble = activeHand && activeHand.cards?.length === 2 && !activeHand.is_doubled && !activeHand.is_stood && myPlayer.chips >= activeHand.bet;
        const canSplit = this.checkCanSplit(activeHand) && myPlayer.hands.length < 4 && myPlayer.chips >= activeHand.bet;
        const canSurrender = activeHand && activeHand.cards?.length === 2 && !activeHand.is_split_hand && !activeHand.is_doubled && !activeHand.is_stood;

        this.btnDouble.disabled = !canDouble;
        this.btnSplit.disabled = !canSplit;
        this.btnSurrender.disabled = !canSurrender;

        const handLabel = myPlayer.hands.length > 1 ? ` (Hand #${myPlayer.active_hand_index + 1})` : "";
        this.actionTurnLabel.textContent = `YOUR TURN${handLabel}`;
      } else {
        this.playerActionControls.classList.add("hidden");
        this.spectatorBanner.classList.remove("hidden");
        const activeP = state.players.find((p) => p.id === state.active_turn_player_id);
        this.spectatorMsg.textContent = activeP ? `${activeP.name}'s turn...` : "Playing round...";
        this.btnHostForceStart.classList.add("hidden");
      }
      return;
    }

    // DEALER / DEALING / LOBBY / RESULT
    this.bettingControls.classList.add("hidden");
    this.playerActionControls.classList.add("hidden");
    this.spectatorBanner.classList.remove("hidden");

    if (state.phase === "LOBBY") {
      this.spectatorMsg.textContent = "Waiting for table host to start round...";
      if (this.isHost) {
        this.btnHostForceStart.classList.remove("hidden");
        this.btnHostForceStart.textContent = "Start Betting Round";
      } else {
        this.btnHostForceStart.classList.add("hidden");
      }
    } else if (state.phase === "DEALING") {
      this.spectatorMsg.textContent = "Dealing cards to players...";
      this.btnHostForceStart.classList.add("hidden");
    } else if (state.phase === "DEALER_TURN") {
      this.spectatorMsg.textContent = "Dealer is drawing...";
      this.btnHostForceStart.classList.add("hidden");
    } else if (state.phase === "ROUND_RESULT") {
      this.spectatorMsg.textContent = "Round resolved. Preparing next hand...";
      this.btnHostForceStart.classList.add("hidden");
    }
  }

  getLocalPlayer() {
    if (!this.currentState || !this.currentState.players) return null;
    return this.currentState.players.find((p) => p.id === this.playerId);
  }

  checkCanSplit(hand) {
    if (!hand || !hand.cards || hand.cards.length !== 2) return false;
    const c1 = hand.cards[0];
    const c2 = hand.cards[1];
    const val1 = ["10", "J", "Q", "K"].includes(c1.rank) ? 10 : (c1.rank === "A" ? 11 : parseInt(c1.rank, 10));
    const val2 = ["10", "J", "Q", "K"].includes(c2.rank) ? 10 : (c2.rank === "A" ? 11 : parseInt(c2.rank, 10));
    return c1.rank === c2.rank || val1 === val2;
  }

  addChipToBet(val) {
    const myPlayer = this.getLocalPlayer();
    if (!myPlayer || myPlayer.is_ready) return;

    const maxBet = this.currentState?.settings?.max_bet ?? 500;
    if (this.pendingBet + val > myPlayer.chips) {
      this.showToast("Not enough chips!");
      return;
    }
    if (this.pendingBet + val > maxBet) {
      this.showToast(`Table maximum bet is $${maxBet}`);
      return;
    }

    this.pendingBet += val;
    sounds.playChipClink();
    this.updateBetDisplay();
  }

  updateBetDisplay() {
    this.userCurrentBet.textContent = `$${this.pendingBet.toLocaleString()}`;
  }

  // --- ROUND RESULTS ---

  showRoundResults(results) {
    this.roundResultsModal.classList.remove("hidden");
    this.resultsTableSummary.innerHTML = "";

    let localResultType = "";

    results.forEach((r) => {
      const isLocal = r.player_id === this.playerId;
      const row = document.createElement("div");

      let statusClass = "push";
      let statusText = "Push";
      if (r.total_net > 0) {
        statusClass = "win";
        statusText = `+$${r.total_net.toLocaleString()}`;
      } else if (r.total_net < 0) {
        statusClass = "lose";
        statusText = `-$${Math.abs(r.total_net).toLocaleString()}`;
      }

      const hasBj = r.hands.some((h) => h.result === "BLACKJACK");
      if (hasBj) {
        statusClass = "blackjack";
      }

      if (isLocal) {
        localResultType = hasBj ? "BLACKJACK" : (r.total_net > 0 ? "WIN" : (r.total_net < 0 ? "LOSE" : "PUSH"));
      }

      row.className = `result-item-row ${statusClass}`;
      row.innerHTML = `
        <span class="result-name">${this.escapeHtml(r.player_name)} ${isLocal ? "(You)" : ""}</span>
        <span class="result-net net-${statusClass}">${statusText}</span>
      `;
      this.resultsTableSummary.appendChild(row);
    });

    // Audio cue
    if (localResultType === "BLACKJACK") {
      sounds.playBlackjack();
    } else if (localResultType === "WIN") {
      sounds.playWinFanfare();
    } else if (localResultType === "LOSE") {
      sounds.playBust();
    }
  }

  // --- HISTORY & HOST MODALS ---

  async openHistoryModal() {
    this.historyModal.classList.remove("hidden");
    this.historyContent.innerHTML = `<p class="text-muted">Loading history...</p>`;

    try {
      let list;
      if (this.socket?.isLocal) {
        list = this.socket.getHistory();
      } else {
        const res = await fetch(`/api/rooms/${this.roomCode}/history`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        list = data.history || [];
      }

      if (list.length === 0) {
        this.historyContent.innerHTML = `<p class="text-muted">No rounds completed yet in this table session.</p>`;
        return;
      }

      let html = "";
      list.slice().reverse().forEach((entry) => {
        const dealerCardsStr = entry.dealer.cards.map((c) => `${c.rank}${this.getSuitSymbol(c.suit)}`).join(" ");
        const dealerResult = entry.dealer.is_busted ? "Busted" : (entry.dealer.is_blackjack ? "Blackjack" : `Total ${entry.dealer.total}`);

        html += `
          <div class="history-entry">
            <div class="history-entry-header">
              <span>Round #${entry.round_number}</span>
              <span>Dealer: ${dealerCardsStr} (${dealerResult})</span>
            </div>
            <div class="history-entry-players">
              ${entry.players.map((p) => {
                const netStr = p.total_net >= 0 ? `+$${p.total_net}` : `-$${Math.abs(p.total_net)}`;
                const netClass = p.total_net > 0 ? "net-win" : (p.total_net < 0 ? "net-lose" : "net-push");
                return `<div style="display:flex;justify-content:space-between;font-size:12px;margin-top:2px;">
                  <span>${this.escapeHtml(p.player_name)}</span>
                  <span class="${netClass}">${netStr}</span>
                </div>`;
              }).join("")}
            </div>
          </div>
        `;
      });
      this.historyContent.innerHTML = html;
    } catch (err) {
      this.historyContent.innerHTML = `<p class="text-muted">Failed to load history.</p>`;
    }
  }

  openHostModal() {
    if (!this.currentState) return;
    this.hostModal.classList.remove("hidden");

    // Populate current settings
    const settings = this.currentState.settings;
    this.hostDeckCount.value = settings.deck_count;
    this.hostTurnTimeout.value = settings.turn_timeout_seconds;
    this.hostBetTimeout.value = settings.betting_timeout_seconds;

    // Populate player kick list
    this.hostPlayerList.innerHTML = "";
    this.currentState.players.forEach((p) => {
      if (p.id === this.playerId) return; // Don't kick self
      const row = document.createElement("div");
      row.className = "host-player-item";
      row.innerHTML = `
        <span>${this.escapeHtml(p.name)} (Seat ${p.seat + 1})</span>
        <button class="btn btn-danger btn-sm" data-kick-id="${p.id}">Kick</button>
      `;
      row.querySelector("button").addEventListener("click", () => {
        if (confirm(`Kick ${p.name} from the table?`)) {
          this.socket.hostKick(p.id);
          row.remove();
        }
      });
      this.hostPlayerList.appendChild(row);
    });

    if (this.currentState.players.length <= 1) {
      this.hostPlayerList.innerHTML = `<p class="text-muted" style="font-size:12px;">No other players at the table.</p>`;
    }
  }

  openThemeModal() {
    this.themeModal.classList.remove("hidden");
    if (this.themeOptions) {
      this.themeOptions.forEach((btn) => {
        if (btn.dataset.theme === this.currentTheme) {
          btn.classList.add("active");
        } else {
          btn.classList.remove("active");
        }
      });
    }
  }

  setTableTheme(theme, showToast = true) {
    this.currentTheme = theme;
    localStorage.setItem("bj_table_theme", theme);
    this.tableView.setTheme(theme);

    if (this.hostTableTheme) {
      this.hostTableTheme.value = theme;
    }

    if (this.themeOptions) {
      this.themeOptions.forEach((btn) => {
        if (btn.dataset.theme === theme) {
          btn.classList.add("active");
        } else {
          btn.classList.remove("active");
        }
      });
    }

    if (showToast) {
      const names = {
        emerald: "Classic Emerald Green",
        burgundy: "Monaco Burgundy Red",
        sapphire: "Vegas Sapphire Blue",
        obsidian: "Obsidian VIP Charcoal",
        amethyst: "Imperial Amethyst Purple",
        cognac: "Monte Carlo Amber"
      };
      this.showToast(`Table felt set to ${names[theme] || theme}!`);
    }
  }

  handleSaveHostSettings(e) {
    e.preventDefault();
    const decks = parseInt(this.hostDeckCount.value, 10);
    const turn = parseInt(this.hostTurnTimeout.value, 10);
    const bet = parseInt(this.hostBetTimeout.value, 10);

    if (this.hostTableTheme) {
      this.setTableTheme(this.hostTableTheme.value, false);
    }

    this.socket.hostSettings(decks, turn, bet);
    this.hostModal.classList.add("hidden");
    this.showToast("Settings updated!");
  }

  getSuitSymbol(suit) {
    const map = { S: "♠", H: "♥", D: "♦", C: "♣" };
    return map[suit] || suit;
  }

  escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }
}

// Boot application when DOM is ready
window.addEventListener("DOMContentLoaded", () => {
  window.app = new BlackjackApp();
});
