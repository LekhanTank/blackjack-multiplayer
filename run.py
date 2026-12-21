"""Launch the multiplayer Blackjack server and print the LAN URL."""

import socket
import sys
import webbrowser
import uvicorn


def get_local_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def main():
    port = 8000
    local_ip = get_local_ip()
    print(f"Blackjack server: http://localhost:{port} (LAN: http://{local_ip}:{port})", flush=True)
    print("Press Ctrl+C to stop.", flush=True)

    if "--no-browser" not in sys.argv:
        try:
            webbrowser.open(f"http://localhost:{port}")
        except Exception:
            pass

    uvicorn.run("backend.app:app", host="0.0.0.0", port=port, reload=False)


if __name__ == "__main__":
    main()
