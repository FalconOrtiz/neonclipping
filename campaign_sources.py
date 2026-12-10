"""Campaign feeds from two more sources: Vyro (public board) and Clipeamos (login behind Clerk).

Vyro is scraped from the public vyro.com/campaigns page — no login needed.
Clipeamos is a Next.js app behind Clerk, so it runs through a dedicated Chrome
instance with its own persistent profile (data/browser-profile): you sign in once
in that profile and the session (and your profile) is kept for next time.
"""

import json
import logging
import re
import subprocess
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from time import monotonic

import requests
import websocket
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
LOG = logging.getLogger(__name__)

VYRO = "https://vyro.com"
CLIPEAMOS = "https://app.clipeamos.com"
CHROME = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
PROFILE = DATA / "browser-profile"
CDP_PORT = 9223
MONEY = re.compile(r"^\$([\d,]+)$")
AGE = re.compile(r"\bago\b")


# ---------------------------------------------------------------- Vyro

def vyro_offers():
    """Public Vyro campaign cards: brand, title, pay per 1M views, age and status."""
    response = requests.get(VYRO + "/campaigns", timeout=(4, 10))
    response.raise_for_status()
    soup = BeautifulSoup(response.text, "html.parser")
    offers = []
    seen = set()
    for anchor in soup.select('a[href^="/campaigns/"]'):
        href = anchor["href"].split("?", 1)[0]
        if href in seen:
            continue
        values = list(anchor.stripped_strings)
        amount_at = next((i for i, v in enumerate(values) if MONEY.match(v)), None)
        if amount_at is None or amount_at == 0:
            continue
        seen.add(href)
        brand = values[0]
        age = next((v for v in values[1:amount_at] if AGE.search(v)), "")
        title = values[amount_at - 1] if amount_at >= 2 and values[amount_at - 1] != brand else ""
        unit = values[amount_at + 1] if amount_at + 1 < len(values) else "Per 1M views"
        image = ""
        img = anchor.find("img", src=True)
        if img and "cdn.vyro.com" in img["src"]:
            image = img["src"]
        offers.append({
            "title": title[:120] or brand[:120],
            "brand": brand[:80],
            "amount": float(values[amount_at].lstrip("$").replace(",", "")),
            "unit": unit[:40],
            "age": age[:20],
            "status": "locked" if "Locked for new posts" in values else "open",
            "image": image,
            "url": VYRO + href,
        })
    offers.sort(key=lambda row: row["amount"], reverse=True)
    return offers[:12]


# ---------------------------------------------------------------- Clipeamos (Chrome + CDP)

class ClipeamosSession:
    """One dedicated Chrome instance with a persistent profile, driven over CDP."""

    def __init__(self):
        self.lock = Lock()
        self.process = None
        self.headless = False
        self.next_check = 0
        self.expires = 0
        self.data = {"logged_in": None, "campaigns": [], "checked": None}

    # -- chrome lifecycle --------------------------------------------------

    def _cdp(self):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json/version", timeout=2) as reply:
                return json.loads(reply.read())
        except (OSError, ValueError):
            return None

    def _launch(self, headless, url):
        if not CHROME.exists():
            raise RuntimeError("Chrome was not found at " + str(CHROME))
        PROFILE.mkdir(parents=True, exist_ok=True)
        args = [str(CHROME), f"--user-data-dir={PROFILE}", f"--remote-debugging-port={CDP_PORT}",
                "--no-first-run", "--no-default-browser-check", "--disable-session-crashed-bubble",
                "--disable-features=Translate"]
        if headless:
            args.append("--headless=new")
        args.append(url)
        self.process = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.headless = headless
        for _ in range(40):
            if self._cdp():
                return
            time.sleep(0.5)
        raise RuntimeError("Chrome did not open its debugging port.")

    def _ensure(self, headless):
        if self._cdp():
            if headless and self.process and not self.headless:
                pass  # a visible window is open; reuse it (it keeps the login too)
            return True
        if self.process and self.process.poll() is None:
            self.process.terminate()
            time.sleep(1)
        self._launch(headless, CLIPEAMOS + "/campanas" if headless else CLIPEAMOS + "/sign-in")
        return True

    def _new_tab(self, url):
        request = urllib.request.Request(f"http://127.0.0.1:{CDP_PORT}/json/new?url={url}", method="PUT")
        try:
            with urllib.request.urlopen(request, timeout=5) as reply:
                tab = json.loads(reply.read())
        except urllib.error.HTTPError:
            with urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json/new?{url}", timeout=5) as reply:
                tab = json.loads(reply.read())
        # Some Chrome builds create the tab at about:blank; navigate it explicitly
        socket = websocket.create_connection(tab["webSocketDebuggerUrl"], timeout=10)
        try:
            socket.send(json.dumps({"id": 1, "method": "Page.navigate", "params": {"url": url}}))
            while True:
                message = json.loads(socket.recv())
                if message.get("id") == 1:
                    break
        finally:
            socket.close()
        return tab

    def _evaluate(self, tab, expression, timeout=20):
        socket = websocket.create_connection(tab["webSocketDebuggerUrl"], timeout=timeout)
        try:
            socket.send(json.dumps({"id": 1, "method": "Runtime.evaluate",
                                    "params": {"expression": expression, "returnByValue": True, "awaitPromise": True}}))
            while True:
                message = json.loads(socket.recv())
                if message.get("id") == 1:
                    return message.get("result", {}).get("result", {}).get("value")
        finally:
            socket.close()

    def _wait_ready(self, tab, timeout=45):
        """Wait until the page finished loading AND its URL stopped changing (Clerd redirects take a while)."""
        deadline = monotonic() + timeout
        last = None
        stable_since = 0
        while monotonic() < deadline:
            state = self._evaluate(tab, "document.readyState")
            href = self._evaluate(tab, "location.href") or ""
            if state == "complete" and href != last:
                last, stable_since = href, monotonic()
            elif href != last:
                last, stable_since = href, monotonic()
            if state == "complete" and href and monotonic() - stable_since > 2.5:
                time.sleep(1.0)  # let the client-side render finish
                return href
            time.sleep(0.8)
        return self._evaluate(tab, "location.href") or ""

    # -- public API ---------------------------------------------------------

    def status(self):
        with self.lock:
            return {"running": bool(self.process and self.process.poll() is None),
                    "logged_in": self.data["logged_in"], "profile": str(PROFILE)}

    def open_login(self):
        """Open the visible Clipeamos window so the user can sign in once."""
        with self.lock:
            if self.process and self.process.poll() is None:
                self.process.terminate()
                time.sleep(1)
            self._launch(False, CLIPEAMOS + "/sign-in")
            return {"ok": True, "message": "Sign in inside the Clipeamos window; the profile keeps your session."}

    def campaigns(self, force=False):
        with self.lock:
            now = monotonic()
            if not force and now < self.next_check:
                return self.data if now < self.expires else {"logged_in": self.data["logged_in"], "campaigns": [], "checked": None}
            self._ensure(True)
            tab = self._new_tab(CLIPEAMOS + "/campanas")
            href = self._wait_ready(tab)
            # Clerk redirects can lag behind: give a delayed /campanas -> /sign-in a moment to land
            time.sleep(3)
            href = self._evaluate(tab, "location.href") or href
            body = self._evaluate(tab, "document.body ? document.body.innerText : ''") or ""
            if "/sign-in" in href or "/sign-up" in href or "Regístrate" in body:
                self.data = {"logged_in": False, "campaigns": [], "checked": datetime.now(timezone.utc).isoformat()}
                self.next_check = now + 60
                self.expires = self.next_check + 300
                return self.data
            # The campaign list renders client-side: wait until the Subir buttons exist
            deadline = monotonic() + 25
            while monotonic() < deadline:
                count = self._evaluate(tab, "document.querySelectorAll('button').length && Array.from(document.querySelectorAll('button')).filter(function(b){return (b.innerText||'').trim()==='Subir';}).length")
                if count:
                    break
                time.sleep(1.5)
            payload = self._evaluate(tab, """
                (function(){
                  var out = [];
                  var btns = Array.from(document.querySelectorAll('button')).filter(function(b){ return (b.innerText||'').trim() === 'Subir'; });
                  btns.forEach(function(b){
                    var el = b;
                    for (var i = 0; i < 10 && el.parentElement; i++) {
                      el = el.parentElement;
                      if ((el.innerText || '').indexOf('CPM') > -1) break;
                    }
                    out.push((el.innerText || '').replace(/\\n+/g, ' | ').slice(0, 300));
                  });
                  return JSON.stringify(out);
                })()
            """)
            campaigns = self._parse(json.loads(payload) if payload else [])
            self.data = {"logged_in": True, "campaigns": campaigns, "checked": datetime.now(timezone.utc).isoformat()}
            self.next_check = monotonic() + 300
            self.expires = self.next_check + 600
            self._save_bank(campaigns)
            return self.data

    BANK = DATA / "clipeamos-campaigns.json"

    def upload_clip(self, campaign="", links=None, title=""):
        """Send published clip links to a Clipeamos campaign through its 'Subir clips' modal."""
        links = [str(l).strip() for l in (links or []) if str(l).strip()]
        if not links:
            return {"ok": False, "message": "Paste at least one clip link (TikTok / Instagram / YouTube)."}
        with self.lock:
            self._ensure(True)
            tab = self._new_tab(CLIPEAMOS + "/campanas")
            self._wait_ready(tab)
            time.sleep(3)
            deadline = monotonic() + 25
            while monotonic() < deadline:
                count = self._evaluate(tab, "Array.from(document.querySelectorAll('button')).filter(function(b){return (b.innerText||'').trim()==='Subir';}).length")
                if count:
                    break
                time.sleep(1.5)
            # open the modal of the matching campaign (fallback: first campaign)
            picked = self._evaluate(tab, """
                (function(){
                  var title = %s;
                  var btns = Array.from(document.querySelectorAll('button')).filter(function(b){return (b.innerText||'').trim()==='Subir';});
                  for (var i = 0; i < btns.length; i++) {
                    var el = btns[i];
                    for (var j = 0; j < 10 && el.parentElement; j++) {
                      el = el.parentElement;
                      if ((el.innerText || '').indexOf('CPM') > -1) break;
                    }
                    if (title && (el.innerText || '').indexOf(title) > -1) { btns[i].click(); return el.innerText.split('\\n')[0].slice(0, 80); }
                  }
                  if (btns.length) { btns[0].click(); return 'first campaign'; }
                  return null;
                })()
            """ % json.dumps(campaign))
            if picked is None:
                return {"ok": False, "message": "No 'Subir' button found — are you logged in?"}
            time.sleep(2)
            filled = self._evaluate(tab, """
                (function(){
                  var links = %s;
                  var t = document.querySelector('textarea[name=links]');
                  if (!t) return 'no-textarea';
                  var set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
                  set.call(t, links.join('\\n'));
                  t.dispatchEvent(new Event('input', {bubbles: true}));
                  var ti = document.querySelector('input[name=title]');
                  if (ti && %s) {
                    var set2 = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                    set2.call(ti, %s);
                    ti.dispatchEvent(new Event('input', {bubbles: true}));
                  }
                  return 'filled';
                })()
            """ % (json.dumps(links), json.dumps(bool(title)), json.dumps(title)))
            if filled != "filled":
                return {"ok": False, "message": "Modal did not open (%s)." % filled}
            time.sleep(1)
            sent = self._evaluate(tab, """
                (function(){
                  var b = Array.from(document.querySelectorAll('button')).filter(function(x){return (x.innerText||'').trim()==='Enviar clip';})[0];
                  if (b) { b.click(); return 'sent'; }
                  return 'no-button';
                })()
            """)
            time.sleep(4)
            modal = self._evaluate(tab, """
                (function(){var d=document.querySelector('[role=dialog],dialog'); return d ? d.innerText.slice(0, 400) : 'closed';})()
            """) or ""
            if "No se envió" in modal or "Ningún clip enviado" in modal:
                reason = modal.replace("Subir clips", "").strip().split("\n")
                reason = " ".join(r.strip() for r in reason if r.strip() and "Subir clips" not in r)[:220]
                return {"ok": False, "campaign": picked, "links": len(links),
                        "message": "Clipeamos no aceptó el clip: " + reason}
            ok = sent == "sent"
            return {"ok": ok, "campaign": picked, "links": len(links),
                    "message": ("Clip enviado a '%s' — se aprueba antes de cobrar." % picked if ok
                                else "Enviado; revisa la ventana de Clipeamos para confirmar.")}

    def vyro_login(self):
        """Open the Vyro login in the same persistent profile (Vyro session stays saved)."""
        with self.lock:
            self._ensure(True)
            self._new_tab("https://app.vyro.com/login")
            return {"ok": True, "message": "Sign in at app.vyro.com inside the window; the profile keeps your session."}

    def _save_bank(self, campaigns):
        """Keep the latest active-campaign snapshot on disk so the data stays fresh and available."""
        try:
            self.BANK.write_text(json.dumps({"updated": datetime.now(timezone.utc).isoformat(),
                                             "campaigns": campaigns}, indent=1), encoding="utf-8")
        except OSError:
            pass

    @staticmethod
    def _parse(cards):
        """Campaign cards: 'Title | $X,XX | CPM | networks | Quedan $A de $B | Subir | Ver'."""
        campaigns = []
        for card in cards:
            parts = [p.strip() for p in card.split("|")]
            if len(parts) < 4:
                continue
            title = parts[0][:120]
            cpm = parts[1] if "CPM" in (parts[2] if len(parts) > 2 else "") else (parts[1] if re.search(r"[\d,]", parts[1]) else "")
            networks = [p for p in parts[1:] if p in ("YouTube", "TikTok", "Instagram")]
            budget = next((p for p in parts if p.startswith("Quedan")), "")
            campaigns.append({
                "title": title,
                "cpm": cpm.replace(" ", ""),
                "networks": networks,
                "budget": budget,
                "url": CLIPEAMOS + "/campanas",
            })
        return campaigns[:30]


SESSION = ClipeamosSession()


class SourceCache:
    """Cached fetch for one source, same shape as DealCache."""

    def __init__(self, fetch, every=600):
        self.fetch = fetch
        self.every = every
        self.lock = Lock()
        self.next_check = 0
        self.expires = 0
        self.data = {"offers": [], "checked": None}

    def get(self):
        with self.lock:
            now = monotonic()
            if now < self.next_check:
                return self.data if now < self.expires else {"offers": [], "checked": None}
            self.next_check = now + 60
            try:
                offers = self.fetch()
            except (requests.RequestException, ValueError, RuntimeError) as exc:
                LOG.info("Campaign source unavailable: %s", exc)
                return self.data if now < self.expires else {"offers": [], "checked": None}
            self.next_check = monotonic() + self.every
            self.expires = self.next_check + 300
            self.data = {"offers": offers, "checked": datetime.now(timezone.utc).isoformat()}
            return self.data


VYRO_CACHE = SourceCache(vyro_offers)