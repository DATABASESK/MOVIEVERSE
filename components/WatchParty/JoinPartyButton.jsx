"use client";

/**
 * "Join Party" header/drawer entry.
 * Guests can join from any page (Home, Catalog...) without first opening
 * a movie: enter name + party code, we ask the host which movie they are
 * watching, then take the guest straight to that movie and auto-join.
 */
import { useState } from "react";

const PEERJS_CDN = "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js";
const ROOM_PREFIX = "movieverse-party-";

let peerJsPromise = null;
function loadPeerJs() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerJsPromise) {
    peerJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = PEERJS_CDN;
      script.async = true;
      script.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error("PeerJS failed")));
      script.onerror = () => reject(new Error("PeerJS failed to load"));
      document.head.appendChild(script);
    });
  }
  return peerJsPromise;
}

export default function JoinPartyButton({ isMobile }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const join = async () => {
    const roomCode = code.trim().toUpperCase();
    if (!roomCode) { setStatus("Enter the party code from your friend."); return; }
    const displayName = name.trim() || "Guest";
    window.localStorage.setItem("movieverse-party-name", displayName);
    setBusy(true);
    setStatus("Joining party…");
    try {
      const Peer = await loadPeerJs();
      const peer = new Peer();
      const timeout = setTimeout(() => {
        try { peer.destroy(); } catch (e) {}
        setBusy(false);
        setStatus("Party not found — the host may have closed the page. Ask for a fresh code.");
      }, 15000);
      peer.on("open", () => {
        const conn = peer.connect(ROOM_PREFIX + roomCode, { reliable: true });
        conn.on("open", () => conn.send({ type: "hello", name: displayName }));
        conn.on("data", (msg) => {
          if (msg?.type === "welcome" && msg.movie?.MovieId) {
            clearTimeout(timeout);
            const m = msg.movie;
            const params = new URLSearchParams({ media_type: m.mediaType || "movie" });
            if (m.mediaType === "tv") {
              params.set("se", String(m.season || 1));
              params.set("ep", String(m.episode || 1));
            }
            params.set("party", roomCode);
            window.sessionStorage.setItem("movieverse-party-autojoin", roomCode);
            setStatus(`Found it! Taking you to “${m.title || "the movie"}”…`);
            try { peer.destroy(); } catch (e) {}
            window.location.href = `/watch/${m.MovieId}?${params.toString()}`;
          }
        });
      });
      peer.on("error", (err) => {
        clearTimeout(timeout);
        setBusy(false);
        setStatus(err.type === "peer-unavailable"
          ? "Party not found. Check the code — the host must keep their page open."
          : "Could not join. Check your connection and retry.");
      });
    } catch (e) {
      setBusy(false);
      setStatus("Watch Party could not load. Check your connection and retry.");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={isMobile
          ? "w-full h-full text-center py-[6px] rounded-md hover:bg-[#242233] border-2 border-transparent hover:border-[#313e5038] text-[#c4c2c7] hover:text-white"
          : "ml-6 text-[#c4c2c7] hover:text-white"}
      >
        🎉 Join Party
      </button>
      {open && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4" onClick={() => !busy && setOpen(false)}>
          <div className="w-full max-w-sm rounded-xl bg-[#1b1a24] p-5 text-slate-100 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="text-lg font-semibold">🎉 Join Watch Party</div>
            <p className="mt-1 text-sm text-slate-400">Enter the party code from your friend — we will take you straight to the movie they are watching.</p>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="mt-4 w-full rounded-md bg-[#262433] px-3 py-2 outline-none placeholder:text-slate-500" />
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Party code (e.g. X5SR34)" className="mt-2 w-full rounded-md bg-[#262433] px-3 py-2 uppercase tracking-widest outline-none placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-500" />
            {status && <div className="mt-3 text-sm text-slate-300">{status}</div>}
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={join} disabled={busy} className="flex-1 rounded-md bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Joining…" : "Join Party"}</button>
              <button type="button" onClick={() => setOpen(false)} disabled={busy} className="rounded-md bg-[#33304a] px-4 py-2 disabled:opacity-50">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
