"use client";

/**
 * Movie Verse Watch Party v1 (zero setup, peer-to-peer via PeerJS).
 *
 * The movie player is a cross-origin embed iframe, so the site cannot
 * control play/pause/seek inside it. Watch Party therefore syncs the
 * *start* (host countdown reloads everyone's player with autoplay at the
 * same moment) and broadcasts host pause/resume cues, chat and reactions.
 *
 * No account, API key or env variable is needed: the host's browser is
 * the room. The host must keep the page open while the party runs.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useWatchContext } from "@/context/Watch";

const PEERJS_CDN =
  "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js";
const ROOM_PREFIX = "movieverse-party-";
const REACTIONS = ["❤️", "😂", "😮", "👏", "🔥", "🍿"];

let peerJsPromise = null;
function loadPeerJs() {
  if (typeof window === "undefined") return Promise.reject(new Error("ssr"));
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerJsPromise) {
    peerJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = PEERJS_CDN;
      script.async = true;
      script.onload = () =>
        window.Peer ? resolve(window.Peer) : reject(new Error("PeerJS failed"));
      script.onerror = () => reject(new Error("PeerJS failed to load"));
      document.head.appendChild(script);
    });
  }
  return peerJsPromise;
}

function formatTime(sec) {
  const t = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = t % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
    : `${m}:${String(ss).padStart(2, "0")}`;
}
function parseTime(str) {
  const parts = String(str || "").trim().split(":").map((x) => parseInt(x, 10));
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0] * 60;
  return null;
}

function makeRoomCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export default function WatchParty() {
  const { MovieId, MovieInfo, season, episode } = useWatchContext();
  const mediaType = MovieInfo?.type === "tv" ? "tv" : "movie";
  const title =
    MovieInfo?.title || MovieInfo?.name || MovieInfo?.original_title || "Movie";

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("idle"); // idle | host | guest
  const [status, setStatus] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [members, setMembers] = useState([]);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [countdown, setCountdown] = useState(null);
  const [banner, setBanner] = useState("");
  const [copied, setCopied] = useState(false);
  const [hostElapsed, setHostElapsed] = useState(null);
  const [syncInput, setSyncInput] = useState("");

  const peerRef = useRef(null);
  const connsRef = useRef(new Map()); // peerId -> { conn, name }
  const modeRef = useRef("idle");
  const codeRef = useRef("");
  const nameRef = useRef("");
  const chatEndRef = useRef(null);
  const countdownTimerRef = useRef(null);
  // Party clock: movie position = baseElapsed + (now - startedAt) while playing.
  const clockRef = useRef({ baseElapsed: 0, startedAt: Date.now(), playing: true });
  const pageOpenedAtRef = useRef(Date.now());

  modeRef.current = mode;
  codeRef.current = code;
  nameRef.current = name;

  const pushMessage = useCallback((msg) => {
    setMessages((prev) => [...prev.slice(-99), { id: `${Date.now()}-${Math.random()}`, ...msg }]);
  }, []);

  const memberList = useCallback(() => {
    const list = [{ id: "host", name: nameRef.current || "Host", host: true }];
    connsRef.current.forEach((entry, peerId) => {
      list.push({ id: peerId, name: entry.name || "Guest", host: false });
    });
    return list;
  }, []);

  const clockElapsed = useCallback(() => {
    const c = clockRef.current;
    return c.baseElapsed + (c.playing ? (Date.now() - c.startedAt) / 1000 : 0);
  }, []);
  const setClock = useCallback((elapsed, playing) => {
    clockRef.current = { baseElapsed: Math.max(0, elapsed || 0), startedAt: Date.now(), playing: playing !== false };
  }, []);

  const broadcast = useCallback((msg, exceptPeerId) => {
    connsRef.current.forEach((entry, peerId) => {
      if (peerId !== exceptPeerId && entry.conn.open) {
        try { entry.conn.send(msg); } catch (e) { /* peer gone */ }
      }
    });
  }, []);

  const restartPlayerTogether = useCallback((startAt) => {
    const tick = () => {
      const remaining = Math.ceil((startAt - Date.now()) / 1000);
      if (remaining > 0) {
        setCountdown(remaining);
        countdownTimerRef.current = setTimeout(tick, 200);
      } else {
        setCountdown(0);
        window.dispatchEvent(new CustomEvent("movieverse:party-restart"));
        setTimeout(() => setCountdown(null), 1200);
      }
    };
    tick();
  }, []);

  const handleMessage = useCallback((msg, fromPeerId) => {
    if (!msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "hello": {
        if (modeRef.current !== "host") return;
        const entry = connsRef.current.get(fromPeerId);
        if (entry) entry.name = msg.name || "Guest";
        const list = memberList();
        setMembers(list);
        broadcast({ type: "members", members: list });
        broadcast({ type: "system", text: `${msg.name || "Guest"} joined the party 🎉` }, fromPeerId);
        pushMessage({ system: true, text: `${msg.name || "Guest"} joined the party 🎉` });
        if (entry?.conn.open) {
          entry.conn.send({
            type: "welcome",
            members: list,
            movie: { MovieId, mediaType, season, episode, title },
            sync: { elapsed: clockElapsed(), playing: clockRef.current.playing },
          });
        }
        break;
      }
      case "welcome": {
        setMembers(msg.members || []);
        if (msg.sync) {
          setClock(msg.sync.elapsed, msg.sync.playing);
          setHostElapsed(msg.sync.elapsed);
          setStatus(`Connected! Host is at ${formatTime(msg.sync.elapsed)} — syncing your player to the same time.`);
          if (msg.sync.elapsed > 20) {
            window.dispatchEvent(new CustomEvent("movieverse:party-seek", { detail: { seconds: Math.floor(msg.sync.elapsed) } }));
            setBanner(`⏩ Host is at ${formatTime(msg.sync.elapsed)}. If your player did not jump there, seek to ${formatTime(msg.sync.elapsed)} manually.`);
            setTimeout(() => setBanner(""), 15000);
          }
        } else {
          setStatus("Connected! Waiting for the host to start.");
        }
        const m = msg.movie;
        if (m && String(m.MovieId) !== String(MovieId)) {
          const params = new URLSearchParams({ media_type: m.mediaType });
          if (m.mediaType === "tv") {
            params.set("se", String(m.season || 1));
            params.set("ep", String(m.episode || 1));
          }
          const partyCode = codeRef.current || code;
          params.set("party", partyCode);
          window.sessionStorage.setItem("movieverse-party-autojoin", partyCode);
          window.location.href = `/watch/${m.MovieId}?${params.toString()}`;
        }
        break;
      }
      case "sync": {
        if (msg.sync) { setClock(msg.sync.elapsed, msg.sync.playing); setHostElapsed(msg.sync.elapsed); }
        break;
      }
      case "members":
        setMembers(msg.members || []);
        break;
      case "chat":
        pushMessage({ name: msg.name, text: msg.text });
        if (modeRef.current === "host") broadcast(msg, fromPeerId);
        break;
      case "system":
        pushMessage({ system: true, text: msg.text });
        break;
      case "countdown":
        setClock(0, true);
        clockRef.current.startedAt = msg.startAt;
        pushMessage({ system: true, text: "Host is starting the movie for everyone…" });
        restartPlayerTogether(msg.startAt);
        break;
      case "pause":
      case "resume": {
        const text = msg.type === "pause"
          ? `⏸️ ${msg.name} paused — pause your player too${msg.at ? ` (around ${msg.at})` : ""}`
          : `▶️ ${msg.name} resumed — press play!`;
        if (msg.type === "pause") setClock(clockElapsed(), false);
        if (msg.type === "resume") setClock(clockElapsed(), true);
        setBanner(text);
        pushMessage({ system: true, text });
        setTimeout(() => setBanner(""), 8000);
        break;
      }
      case "reaction":
        pushMessage({ system: true, text: `${msg.name} ${msg.emoji}` });
        if (modeRef.current === "host") broadcast(msg, fromPeerId);
        break;
      default:
        break;
    }
  }, [MovieId, mediaType, season, episode, title, code, broadcast, memberList, pushMessage, restartPlayerTogether, clockElapsed, setClock]);

  const leaveParty = useCallback(() => {
    connsRef.current.forEach((entry) => { try { entry.conn.close(); } catch (e) {} });
    connsRef.current.clear();
    if (peerRef.current) { try { peerRef.current.destroy(); } catch (e) {} }
    peerRef.current = null;
    setMode("idle");
    setMembers([]);
    setStatus("");
    setCountdown(null);
  }, []);

  const createParty = useCallback(async () => {
    const displayName = name.trim() || "Host";
    setName(displayName);
    setStatus("Creating your party…");
    try {
      const Peer = await loadPeerJs();
      const roomCode = makeRoomCode();
      const peer = new Peer(ROOM_PREFIX + roomCode);
      peerRef.current = peer;
      peer.on("open", () => {
        setClock((Date.now() - pageOpenedAtRef.current) / 1000, true);
        setCode(roomCode);
        setMode("host");
        setMembers([{ id: "host", name: displayName, host: true }]);
        setStatus("Party created! Share the link with your friends.");
        pushMessage({ system: true, text: `Party created for “${title}”. Share the link!` });
      });
      peer.on("connection", (conn) => {
        connsRef.current.set(conn.peer, { conn, name: "Guest" });
        conn.on("data", (data) => handleMessage(data, conn.peer));
        conn.on("close", () => {
          const entry = connsRef.current.get(conn.peer);
          connsRef.current.delete(conn.peer);
          const list = memberList();
          setMembers(list);
          broadcast({ type: "members", members: list });
          if (entry?.name) {
            broadcast({ type: "system", text: `${entry.name} left the party` });
            pushMessage({ system: true, text: `${entry.name} left the party` });
          }
        });
      });
      peer.on("error", (err) => {
        setStatus(err.type === "unavailable-id"
          ? "That room code was taken, please try again."
          : "Could not create the party. Check your connection and retry.");
      });
    } catch (e) {
      setStatus("Watch Party could not load. Check your connection and retry.");
    }
  }, [name, title, handleMessage, memberList, broadcast, pushMessage, setClock]);

  const joinParty = useCallback(async (rawCode) => {
    const roomCode = (rawCode || joinCode).trim().toUpperCase();
    if (!roomCode) { setStatus("Enter the party code from your friend."); return; }
    const displayName = name.trim() || "Guest";
    setName(displayName);
    setStatus("Joining party…");
    try {
      const Peer = await loadPeerJs();
      const peer = new Peer();
      peerRef.current = peer;
      const joinTimeout = setTimeout(() => {
        if (modeRef.current !== "guest") {
          try { peer.destroy(); } catch (e) {}
          setStatus("Party not found — the host may have closed the page. Ask the host to create a new party and share a fresh link.");
        }
      }, 15000);
      peer.on("open", () => {
        const conn = peer.connect(ROOM_PREFIX + roomCode, { reliable: true });
        connsRef.current.set(conn.peer, { conn, name: "Host" });
        conn.on("open", () => {
          clearTimeout(joinTimeout);
          setCode(roomCode);
          setMode("guest");
          conn.send({ type: "hello", name: displayName });
          pushMessage({ system: true, text: "You joined the party 🎉" });
        });
        conn.on("data", (data) => handleMessage(data, conn.peer));
        conn.on("close", () => {
          setStatus("The host ended the party.");
          setMode("idle");
        });
        conn.on("error", () => setStatus("Connection to the party was lost."));
      });
      peer.on("error", (err) => {
        setStatus(err.type === "peer-unavailable"
          ? "Party not found. Check the code — the host must keep their page open."
          : "Could not join. Check your connection and retry.");
      });
    } catch (e) {
      setStatus("Watch Party could not load. Check your connection and retry.");
    }
  }, [joinCode, name, handleMessage, pushMessage]);

  // Auto-open when arriving from a shared party link (?party=CODE).
  useEffect(() => {
    const saved = window.localStorage.getItem("movieverse-party-name");
    if (saved) setName(saved);
    const params = new URLSearchParams(window.location.search);
    const partyParam = params.get("party");
    if (partyParam) {
      setOpen(true);
      setJoinCode(partyParam.toUpperCase());
      const autojoin = window.sessionStorage.getItem("movieverse-party-autojoin");
      if (autojoin && autojoin === partyParam.toUpperCase()) {
        window.sessionStorage.removeItem("movieverse-party-autojoin");
        setStatus("Joining your friend's party…");
        setTimeout(() => joinParty(partyParam.toUpperCase()), 600);
      } else {
        setStatus("Your friend invited you! Enter your name and tap Join Party.");
      }
    }
    return () => {
      if (countdownTimerRef.current) clearTimeout(countdownTimerRef.current);
      if (peerRef.current) { try { peerRef.current.destroy(); } catch (e) {} }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (name.trim()) window.localStorage.setItem("movieverse-party-name", name.trim());
  }, [name]);

  useEffect(() => {
    if (mode === "idle") return undefined;
    const tick = () => {
      setHostElapsed(clockElapsed());
      if (modeRef.current === "host") {
        broadcast({ type: "sync", sync: { elapsed: clockElapsed(), playing: clockRef.current.playing } });
      }
    };
    tick();
    const id = setInterval(tick, 15000);
    return () => clearInterval(id);
  }, [mode, broadcast, clockElapsed]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const shareLink = () => {
    const params = new URLSearchParams({ media_type: mediaType });
    if (mediaType === "tv") {
      params.set("se", String(season || 1));
      params.set("ep", String(episode || 1));
    }
    params.set("party", code);
    return `${window.location.origin}/watch/${MovieId}?${params.toString()}`;
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setStatus(shareLink());
    }
  };

  const sendChat = () => {
    const text = draft.trim();
    if (!text || mode === "idle") return;
    const msg = { type: "chat", name: nameRef.current || "Guest", text };
    pushMessage({ name: msg.name, text });
    broadcast(msg);
    setDraft("");
  };

  const sendReaction = (emoji) => {
    if (mode === "idle") return;
    const msg = { type: "reaction", name: nameRef.current || "Guest", emoji };
    pushMessage({ system: true, text: `${msg.name} ${emoji}` });
    broadcast(msg);
  };

  const startTogether = () => {
    if (mode !== "host") return;
    const startAt = Date.now() + 4000;
    setClock(0, true);
    clockRef.current.startedAt = startAt;
    broadcast({ type: "countdown", startAt });
    pushMessage({ system: true, text: "Starting the movie for everyone…" });
    restartPlayerTogether(startAt);
  };

  const sendPauseCue = (type) => {
    if (mode === "idle") return;
    const msg = { type, name: nameRef.current || "Guest" };
    handleMessage(msg, "self");
    broadcast(msg);
  };

  const inParty = mode !== "idle";

  return (
    <div className="w-full shrink-0 bg-[#1b1a24] text-slate-100 rounded-md mt-3 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3 font-semibold"
      >
        <span>🎉 Watch Party {inParty ? `· ${code} · ${members.length} watching` : ""}</span>
        <span className="text-slate-400 text-sm">{open ? "Hide" : "Watch with friends"}</span>
      </button>

      {countdown !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 pointer-events-none">
          <div className="text-center">
            <div className="text-8xl font-extrabold">{countdown === 0 ? "▶️" : countdown}</div>
            <div className="mt-2 text-slate-200">Movie starting for everyone…</div>
          </div>
        </div>
      )}

      {open && (
        <div className="px-4 pb-4 flex flex-col gap-3">
          {banner && (
            <div className="bg-[#e50914] text-white rounded-md px-3 py-2 text-sm font-semibold">
              {banner}
            </div>
          )}
          {status && <div className="text-sm text-slate-300">{status}</div>}

          {!inParty && (
            <div className="flex flex-col gap-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                maxLength={24}
                className="bg-[#2a2938] rounded-md px-3 py-2 outline-none"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={createParty}
                  className="bg-[#e50914] hover:bg-[#f6121d] text-white font-semibold rounded-md px-4 py-2"
                >
                  Create Party
                </button>
                <input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="Party code"
                  maxLength={6}
                  className="bg-[#2a2938] rounded-md px-3 py-2 outline-none uppercase w-32"
                />
                <button
                  type="button"
                  onClick={() => joinParty()}
                  className="bg-[#484460] hover:bg-[#554f73] font-semibold rounded-md px-4 py-2"
                >
                  Join Party
                </button>
              </div>
              <p className="text-xs text-slate-400">
                No login needed. The host creates a party and shares the link;
                everyone starts the movie together with a countdown, chat and reactions.
              </p>
            </div>
          )}

          {inParty && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="bg-[#2a2938] rounded-md px-3 py-1 font-mono tracking-widest">{code}</span>
                {members.map((m) => (
                  <span key={m.id} className="bg-[#2a2938] rounded-full px-3 py-1">
                    {m.host ? "👑 " : ""}{m.name}
                  </span>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 bg-[#14131c] rounded-md px-3 py-2 text-sm">
                <span>🕐 {mode === "host" ? "Party time" : "Host is at"} <b>{formatTime(hostElapsed || 0)}</b></span>
                {mode === "guest" && (
                  <button type="button" onClick={() => {
                    const sec = Math.floor(clockElapsed());
                    window.dispatchEvent(new CustomEvent("movieverse:party-seek", { detail: { seconds: sec } }));
                    setBanner(`⏩ Syncing to ${formatTime(sec)}. If the player does not jump, seek to ${formatTime(sec)} manually.`);
                    setTimeout(() => setBanner(""), 12000);
                  }} className="bg-[#e50914] hover:bg-[#f6121d] text-white font-semibold rounded-md px-3 py-1">
                    Sync to host
                  </button>
                )}
                {mode === "host" && (
                  <>
                    <input value={syncInput} onChange={(e) => setSyncInput(e.target.value)} placeholder="My time e.g. 24:10" className="bg-[#2a2938] rounded-md px-2 py-1 outline-none w-32" />
                    <button type="button" onClick={() => {
                      const sec = parseTime(syncInput);
                      if (sec === null) { setStatus("Enter your current movie time like 24:10 or 1:05:30."); return; }
                      setClock(sec, true);
                      setHostElapsed(sec);
                      broadcast({ type: "sync", sync: { elapsed: sec, playing: true } });
                      setStatus(`Party time set to ${formatTime(sec)}. Guests joining now will sync to this time.`);
                    }} className="bg-[#484460] hover:bg-[#554f73] font-semibold rounded-md px-3 py-1">
                      Set party time
                    </button>
                  </>
                )}
              </div>

              {mode === "host" && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={copyLink}
                    className="bg-[#484460] hover:bg-[#554f73] font-semibold rounded-md px-4 py-2">
                    {copied ? "Link copied ✓" : "Copy invite link"}
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(`Join my Movie Verse Watch Party for “${title}” 🎉 ${shareLink()}`)}`}
                    target="_blank" rel="noreferrer"
                    className="bg-[#128c4a] hover:bg-[#16a556] text-white font-semibold rounded-md px-4 py-2"
                  >
                    Share on WhatsApp
                  </a>
                  <button type="button" onClick={startTogether}
                    className="bg-[#e50914] hover:bg-[#f6121d] text-white font-semibold rounded-md px-4 py-2">
                    ▶️ Start Together
                  </button>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => sendPauseCue("pause")}
                  className="bg-[#2a2938] hover:bg-[#353347] rounded-md px-3 py-2 text-sm">
                  ⏸️ I paused
                </button>
                <button type="button" onClick={() => sendPauseCue("resume")}
                  className="bg-[#2a2938] hover:bg-[#353347] rounded-md px-3 py-2 text-sm">
                  ▶️ I resumed
                </button>
                {REACTIONS.map((emoji) => (
                  <button key={emoji} type="button" onClick={() => sendReaction(emoji)}
                    className="bg-[#2a2938] hover:bg-[#353347] rounded-md px-2 py-2">
                    {emoji}
                  </button>
                ))}
                <button type="button" onClick={leaveParty}
                  className="ml-auto text-red-400 hover:text-red-300 rounded-md px-3 py-2 text-sm">
                  Leave party
                </button>
              </div>

              <div className="bg-[#14131c] rounded-md p-3 h-44 overflow-y-auto flex flex-col gap-1 text-sm">
                {messages.length === 0 && (
                  <div className="text-slate-500">Chat with your party here…</div>
                )}
                {messages.map((m) => (
                  <div key={m.id} className={m.system ? "text-slate-400 italic" : ""}>
                    {m.system ? m.text : (<><b>{m.name}:</b> {m.text}</>)}
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>

              <div className="flex gap-2">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") sendChat(); }}
                  placeholder="Message your party…"
                  maxLength={300}
                  className="flex-1 bg-[#2a2938] rounded-md px-3 py-2 outline-none"
                />
                <button type="button" onClick={sendChat}
                  className="bg-[#e50914] hover:bg-[#f6121d] text-white font-semibold rounded-md px-4 py-2">
                  Send
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
