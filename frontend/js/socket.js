// WebSocket client wrapper for real-time table synchronization

export class TableSocket {
  constructor(roomCode, playerId, playerName, callbacks = {}) {
    this.roomCode = roomCode.toUpperCase();
    this.playerId = playerId;
    this.playerName = playerName;
    this.callbacks = callbacks;
    this.ws = null;
    this.isExplicitClose = false;
  }

  connect() {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const host = window.location.host;
    const url = `${protocol}//${host}/ws/${this.roomCode}/${this.playerId}`;

    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      // Send initial JOIN handshake
      this.send("JOIN", { name: this.playerName });
      if (this.callbacks.onConnect) this.callbacks.onConnect();
    };

    this.ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        const { type, data } = payload;
        this.dispatch(type, data);
      } catch (err) {
        console.error("Failed to parse websocket message:", err);
      }
    };

    this.ws.onclose = () => {
      if (!this.isExplicitClose && this.callbacks.onDisconnect) {
        this.callbacks.onDisconnect();
      }
    };

    this.ws.onerror = (err) => {
      if (this.callbacks.onError) this.callbacks.onError(err);
    };
  }

  dispatch(type, data) {
    switch (type) {
      case "TABLE_STATE":
        if (this.callbacks.onTableState) this.callbacks.onTableState(data);
        break;
      case "TIMER_TICK":
        if (this.callbacks.onTimerTick) this.callbacks.onTimerTick(data);
        break;
      case "CHAT_MESSAGE":
        if (this.callbacks.onChatMessage) this.callbacks.onChatMessage(data);
        break;
      case "EMOJI_REACTION":
        if (this.callbacks.onEmojiReaction) this.callbacks.onEmojiReaction(data);
        break;
      case "KICKED":
        if (this.callbacks.onKicked) this.callbacks.onKicked(data);
        break;
      case "ERROR":
        if (this.callbacks.onError) this.callbacks.onError(data);
        break;
      default:
        console.log("Unhandled event type:", type, data);
    }
  }

  send(type, data = {}) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, data }));
    }
  }

  placeBet(bet) {
    this.send("PLACE_BET", { bet });
  }

  hit() {
    this.send("HIT");
  }

  stand() {
    this.send("STAND");
  }

  double() {
    this.send("DOUBLE");
  }

  split() {
    this.send("SPLIT");
  }

  surrender() {
    this.send("SURRENDER");
  }

  sendChat(text) {
    this.send("CHAT", { text });
  }

  sendEmoji(emoji) {
    this.send("EMOJI", { emoji });
  }

  hostStart() {
    this.send("HOST_START");
  }

  hostKick(targetId) {
    this.send("HOST_KICK", { target_id: targetId });
  }

  hostResetChips() {
    this.send("HOST_RESET_CHIPS");
  }

  hostSettings(deckCount, turnTimeout, betTimeout) {
    this.send("HOST_SETTINGS", {
      deck_count: deckCount,
      turn_timeout: turnTimeout,
      betting_timeout: betTimeout
    });
  }

  disconnect() {
    this.isExplicitClose = true;
    if (this.ws) {
      this.ws.close();
    }
  }
}
