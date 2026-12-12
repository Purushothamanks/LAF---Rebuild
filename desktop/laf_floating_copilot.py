"""
LAF Native Windows Floating Logo Co-Pilot
Floats as a circular LAF Logo always-on-top over every Windows application.
Click the LAF Logo to open the chat box and ask anything about your entire screen or active apps.
Uses Python stdlib (tkinter, ctypes, urllib) + native Windows .NET screen capture (zero pip installs required).
"""

import base64
import ctypes
import ctypes.wintypes
import json
import os
import subprocess
import tempfile
import threading
import tkinter as tk
import urllib.error
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
LOGO_PATH = ROOT_DIR / "public" / "logo.png"
ENV_PATH = ROOT_DIR / ".env"

TRANS_COLOR = "#010203"
BG_MAIN = "#090d16"
BG_HEADER = "#0f1523"
BG_CARD = "#151c2e"
BORDER_BLUE = "#3b82f6"
GREEN_LIVE = "#10b981"
TEXT_PRIMARY = "#f8fafc"
TEXT_MUTED = "#94a3b8"


def load_gemini_key() -> str:
    for env_var in ("GEMINI_API_KEY", "VITE_GEMINI_API_KEY", "LAF_API_KEY"):
        val = os.environ.get(env_var, "").strip()
        if val.startswith(("AIza", "AQ.")):
            return val
    if ENV_PATH.exists():
        try:
            for line in ENV_PATH.read_text(encoding="utf-8", errors="ignore").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k in ("GEMINI_API_KEY", "VITE_GEMINI_API_KEY", "LAF_API_KEY") and v.startswith(("AIza", "AQ.")):
                    return v
        except Exception:
            pass
    return ""


def get_foreground_window_title() -> str:
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return ""
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return ""
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        return buf.value.strip()
    except Exception:
        return ""


def capture_full_screen_jpeg_b64() -> str:
    tmp_file = tempfile.NamedTemporaryFile(suffix=".jpg", delete=False)
    tmp_path = tmp_file.name
    tmp_file.close()

    ps_script = f"""
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$g.Dispose()
$targetW = [Math]::Min(1920, $bounds.Width)
$targetH = [int]($bounds.Height * ($targetW / [double]$bounds.Width))
if ($targetW -lt $bounds.Width) {{
  $scaled = New-Object System.Drawing.Bitmap($bmp, $targetW, $targetH)
  $bmp.Dispose()
  $bmp = $scaled
}}
$encoder = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object {{ $_.MimeType -eq 'image/jpeg' }} | Select-Object -First 1
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]88)
$bmp.Save('{tmp_path.replace("'", "''")}', $encoder, $ep)
$bmp.Dispose()
"""
    try:
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        subprocess.run(
            ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
            check=True,
            timeout=10,
            creationflags=creation_flags,
        )
        raw = Path(tmp_path).read_bytes()
        return base64.b64encode(raw).decode("ascii")
    finally:
        try:
            Path(tmp_path).unlink(missing_ok=True)
        except Exception:
            pass


def ask_gemini_vision(api_key: str, question: str, image_b64: str, active_window: str) -> str:
    if not api_key:
        return "GEMINI_API_KEY not found in environment or .env."

    system_prompt = (
        "You are LAF System Co-Pilot floating on the user's Windows desktop. "
        "Read the ENTIRE captured screen and open applications carefully (top to bottom, left to right — "
        "all windows, editors, terminals, browsers, dialogs, and taskbars) and answer the user's question "
        "accurately, clearly, and concisely."
    )
    user_prompt = (
        f"ACTIVE APPLICATION WINDOW: {active_window or 'Windows Desktop'}\n"
        f"USER QUESTION: {question}"
    )

    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inlineData": {"mimeType": "image/jpeg", "data": image_b64}},
                    {"text": user_prompt},
                ],
            }
        ],
        "generationConfig": {"temperature": 0.25, "maxOutputTokens": 1500},
    }
    body = json.dumps(payload).encode("utf-8")

    for model in ("gemini-3.8-flash", "gemini-flash-latest", "gemini-3.1-flash-lite"):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=22) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                text = (
                    data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                )
                if text:
                    return text
        except urllib.error.HTTPError:
            continue
        except Exception:
            continue
    return "Could not reach LAF Vision right now. Check your network or API key."


class LafFloatingApp:
    def __init__(self):
        self.api_key = load_gemini_key()
        self.root = tk.Tk()
        self.root.overrideredirect(True)
        self.root.attributes("-topmost", True)
        self.root.configure(bg=TRANS_COLOR)
        try:
            self.root.wm_attributes("-transparentcolor", TRANS_COLOR)
        except Exception:
            pass

        self.screen_w = self.root.winfo_screenwidth()
        self.screen_h = self.root.winfo_screenheight()
        self.orb_size = 66
        self.orb_x = self.screen_w - self.orb_size - 28
        self.orb_y = self.screen_h - self.orb_size - 84
        self.root.geometry(f"{self.orb_size}x{self.orb_size}+{self.orb_x}+{self.orb_y}")

        self.logo_img = self._load_logo(12)
        self.header_logo = self._load_logo(26)
        self.last_external_window = "Windows Desktop"
        self.is_asking = False
        self.chat_win = None
        self.drag_state = {"x": 0, "y": 0, "moved": False}

        self._build_orb()
        self._poll_foreground_window()

    def _load_logo(self, subsample_factor: int):
        if LOGO_PATH.exists():
            try:
                img = tk.PhotoImage(file=str(LOGO_PATH))
                return img.subsample(subsample_factor, subsample_factor)
            except Exception:
                return None
        return None

    def _build_orb(self):
        canvas = tk.Canvas(
            self.root,
            width=self.orb_size,
            height=self.orb_size,
            bg=TRANS_COLOR,
            highlightthickness=0,
            cursor="hand2",
        )
        canvas.pack(fill="both", expand=True)

        pad = 3
        canvas.create_oval(
            pad, pad, self.orb_size - pad, self.orb_size - pad,
            fill="#0b1222", outline=GREEN_LIVE, width=3
        )
        if self.logo_img:
            canvas.create_image(self.orb_size // 2, self.orb_size // 2, image=self.logo_img)
        else:
            canvas.create_text(
                self.orb_size // 2, self.orb_size // 2,
                text="LAF", fill=TEXT_PRIMARY, font=("Segoe UI", 11, "bold")
            )
        # Live status dot
        canvas.create_oval(
            self.orb_size - 16, self.orb_size - 16,
            self.orb_size - 4, self.orb_size - 4,
            fill=GREEN_LIVE, outline=BG_MAIN, width=2
        )

        canvas.bind("<ButtonPress-1>", self._on_orb_press)
        canvas.bind("<B1-Motion>", self._on_orb_drag)
        canvas.bind("<ButtonRelease-1>", self._on_orb_release)
        canvas.bind("<Button-3>", lambda _e: self.root.destroy())

    def _poll_foreground_window(self):
        title = get_foreground_window_title()
        if title and "LAF" not in title:
            self.last_external_window = title
        self.root.after(1200, self._poll_foreground_window)

    def _on_orb_press(self, event):
        self.drag_state = {"x": event.x_root, "y": event.y_root, "moved": False, "ox": self.orb_x, "oy": self.orb_y}

    def _on_orb_drag(self, event):
        dx = event.x_root - self.drag_state["x"]
        dy = event.y_root - self.drag_state["y"]
        if abs(dx) > 5 or abs(dy) > 5:
            self.drag_state["moved"] = True
        if self.drag_state["moved"]:
            nx = max(8, min(self.screen_w - self.orb_size - 8, self.drag_state["ox"] + dx))
            ny = max(8, min(self.screen_h - self.orb_size - 8, self.drag_state["oy"] + dy))
            self.orb_x, self.orb_y = nx, ny
            self.root.geometry(f"{self.orb_size}x{self.orb_size}+{nx}+{ny}")

    def _on_orb_release(self, _event):
        if not self.drag_state.get("moved"):
            self.open_chat_box()

    def open_chat_box(self):
        if self.chat_win and self.chat_win.winfo_exists():
            self.chat_win.lift()
            self.entry.focus_set()
            return

        w, h = 360, 420
        cx = max(12, min(self.screen_w - w - 12, self.orb_x + self.orb_size - w))
        cy = self.orb_y - h - 10
        if cy < 12:
            cy = min(self.screen_h - h - 12, self.orb_y + self.orb_size + 10)

        win = tk.Toplevel(self.root)
        win.overrideredirect(True)
        win.attributes("-topmost", True)
        win.configure(bg=BORDER_BLUE)
        win.geometry(f"{w}x{h}+{cx}+{cy}")
        self.chat_win = win

        inner = tk.Frame(win, bg=BG_MAIN)
        inner.pack(fill="both", expand=True, padx=1, pady=1)

        header = tk.Frame(inner, bg=BG_HEADER, height=40)
        header.pack(fill="x")
        if self.header_logo:
            tk.Label(header, image=self.header_logo, bg=BG_HEADER).pack(side="left", padx=(10, 6), pady=6)
        tk.Label(
            header, text="LAF System Co-Pilot", fg=TEXT_PRIMARY, bg=BG_HEADER,
            font=("Segoe UI", 10, "bold")
        ).pack(side="left", pady=6)

        tk.Button(
            header, text="✕", command=self.root.destroy,
            bg=BG_HEADER, fg="#f87171", bd=0, cursor="hand2", font=("Segoe UI", 10, "bold")
        ).pack(side="right", padx=(2, 10))
        tk.Button(
            header, text="—", command=win.destroy,
            bg=BG_HEADER, fg=TEXT_MUTED, bd=0, cursor="hand2", font=("Segoe UI", 10, "bold")
        ).pack(side="right", padx=6)

        self.status_lbl = tk.Label(
            inner,
            text=f"Seeing entire system • {self.last_external_window[:38]}",
            fg=TEXT_MUTED, bg=BG_MAIN, anchor="w", font=("Segoe UI", 8)
        )
        self.status_lbl.pack(fill="x", padx=10, pady=(6, 2))

        self.feed = tk.Text(
            inner, bg=BG_MAIN, fg=TEXT_PRIMARY, bd=0, wrap="word",
            font=("Segoe UI", 9), padx=10, pady=6, state="disabled"
        )
        self.feed.pack(fill="both", expand=True)
        self.feed.tag_config("user", foreground="#93c5fd", font=("Segoe UI", 9, "bold"))
        self.feed.tag_config("laf", foreground="#34d399", font=("Segoe UI", 9, "bold"))
        self.feed.tag_config("body", foreground=TEXT_PRIMARY, font=("Segoe UI", 9))

        self._append_msg("LAF", "Watching your whole screen silently. Type any question below.")

        bottom = tk.Frame(inner, bg=BG_HEADER)
        bottom.pack(fill="x", padx=8, pady=8)

        self.entry = tk.Entry(
            bottom, bg=BG_CARD, fg=TEXT_PRIMARY, insertbackground=TEXT_PRIMARY,
            bd=0, font=("Segoe UI", 10)
        )
        self.entry.pack(side="left", fill="x", expand=True, ipady=7, padx=(8, 6))
        self.entry.bind("<Return>", lambda _e: self._send_question())

        self.send_btn = tk.Button(
            bottom, text="Ask", command=self._send_question,
            bg=BORDER_BLUE, fg="#ffffff", bd=0, cursor="hand2",
            font=("Segoe UI", 9, "bold"), padx=12, pady=6
        )
        self.send_btn.pack(side="right", padx=(0, 4))
        self.entry.focus_set()

    def _append_msg(self, sender: str, text: str):
        if not self.chat_win or not self.chat_win.winfo_exists():
            return
        self.feed.configure(state="normal")
        tag = "user" if sender == "You" else "laf"
        self.feed.insert("end", f"{sender}: ", tag)
        self.feed.insert("end", f"{text}\n\n", "body")
        self.feed.configure(state="disabled")
        self.feed.see("end")

    def _send_question(self):
        if self.is_asking:
            return
        q = self.entry.get().strip()
        if not q:
            return
        self.entry.delete(0, "end")
        self._append_msg("You", q)
        self.is_asking = True
        self.status_lbl.configure(text="Reading entire screen & apps...")
        self.send_btn.configure(state="disabled")

        # Briefly hide LAF chat box during capture so it does not cover the app behind it
        if self.chat_win and self.chat_win.winfo_exists():
            self.chat_win.withdraw()
        self.root.update_idletasks()

        def worker():
            try:
                img_b64 = capture_full_screen_jpeg_b64()
                answer = ask_gemini_vision(self.api_key, q, img_b64, self.last_external_window)
            except Exception as exc:
                answer = f"Capture error: {exc}"
            self.root.after(0, lambda: self._finish_answer(answer))

        threading.Thread(target=worker, daemon=True).start()

    def _finish_answer(self, answer: str):
        self.is_asking = False
        if self.chat_win and self.chat_win.winfo_exists():
            self.chat_win.deiconify()
            self.chat_win.lift()
            self.status_lbl.configure(text=f"Seeing entire system • {self.last_external_window[:38]}")
            self.send_btn.configure(state="normal")
            self._append_msg("LAF", answer)
            self.entry.focus_set()

    def run(self):
        self.root.mainloop()


if __name__ == "__main__":
    LafFloatingApp().run()
