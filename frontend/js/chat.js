// Chat and Emoji Reaction Controller

export class ChatController {
  constructor(socket, onUnreadCountChange) {
    this.socket = socket;
    this.onUnreadCountChange = onUnreadCountChange;
    this.isDrawerOpen = false;
    this.unreadCount = 0;

    this.messagesContainer = document.getElementById("chat-messages");
    this.drawer = document.getElementById("chat-drawer");
    this.input = document.getElementById("chat-input");
    this.form = document.getElementById("chat-form");
    this.unreadBadge = document.getElementById("chat-unread-badge");

    this.initEvents();
  }

  initEvents() {
    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (text) {
        this.socket.sendChat(text);
        this.input.value = "";
      }
    });

    // Quick emoji bar
    document.querySelectorAll(".btn-emoji").forEach((btn) => {
      btn.addEventListener("click", () => {
        const emoji = btn.dataset.emoji;
        if (emoji) {
          this.socket.sendEmoji(emoji);
        }
      });
    });

    // Toggle drawer
    document.getElementById("btn-chat-toggle").addEventListener("click", () => {
      this.toggleDrawer();
    });
    document.getElementById("btn-close-chat").addEventListener("click", () => {
      this.closeDrawer();
    });
  }

  setSocket(socket) {
    this.socket = socket;
  }

  toggleDrawer() {
    this.isDrawerOpen = !this.isDrawerOpen;
    if (this.isDrawerOpen) {
      this.drawer.classList.remove("closed");
      this.unreadCount = 0;
      this.updateBadge();
      this.scrollToBottom();
      this.input.focus();
    } else {
      this.drawer.classList.add("closed");
    }
  }

  closeDrawer() {
    this.isDrawerOpen = false;
    this.drawer.classList.add("closed");
  }

  updateBadge() {
    if (this.unreadCount > 0) {
      this.unreadBadge.textContent = this.unreadCount > 9 ? "9+" : this.unreadCount;
      this.unreadBadge.classList.remove("hidden");
    } else {
      this.unreadBadge.classList.add("hidden");
    }
  }

  addMessage(msg) {
    const bubble = document.createElement("div");
    bubble.className = `chat-bubble ${msg.is_system ? "system-msg" : ""}`;

    const sender = document.createElement("span");
    sender.className = "chat-sender";
    sender.textContent = msg.sender_name;

    const content = document.createElement("span");
    content.className = "chat-text";
    content.textContent = msg.text;

    bubble.appendChild(sender);
    bubble.appendChild(content);

    this.messagesContainer.appendChild(bubble);
    this.scrollToBottom();

    if (!this.isDrawerOpen) {
      this.unreadCount++;
      this.updateBadge();
    }
  }

  triggerEmoji(playerId, emoji) {
    const seatEl = Array.from(document.querySelectorAll("[data-player-id]"))
      .find((el) => el.dataset.playerId === playerId);
    if (!seatEl) return;

    const reactionEl = document.createElement("div");
    reactionEl.className = "reaction-floating";
    reactionEl.textContent = emoji;

    // Random horizontal jitter for multiple emojis
    const jitter = (Math.random() - 0.5) * 24;
    reactionEl.style.left = `calc(50% + ${jitter}px)`;

    seatEl.appendChild(reactionEl);

    setTimeout(() => {
      reactionEl.remove();
    }, 1800);
  }

  scrollToBottom() {
    this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
  }
}
