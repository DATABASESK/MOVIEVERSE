"use client";

/**
 * Send to TV + phone remote.
 *
 * Phone side: creates a cast room, shows a QR code + 6-letter code.
 * TV side: opens /tv, enters the code (or scans the QR), the movie opens
 * on the TV and this phone becomes the remote.
 *
 * If this page itself was opened by a cast (?cast=CODE, i.e. we ARE the
 * TV), the component connects back to the phone and obeys remote commands:
 * restart, pause/resume cues, next episode, on-screen message, stop.
 *
 * The player is a cross-origin embed, so pause/resume are on-screen cues
 * (same approach as Watch Party); restart/next-episode/navigation are real.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useWatchContext } from "@/context/Watch";
import { CAST_PREFIX, loadPeerJs, makeCastCode } from "./castPeer";

export default function CastToTV() {
  const { MovieId, MovieInfo, season, episode } = useWatchContext();
  const mediaType = MovieInfo?.type === "tv" ? "tv" : "movie";
  const title =
    MovieInfo?.title || MovieInfo?.name || MovieInfo?.original_title || "Movie";

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("idle"); // idle | phone | tv
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("");
  const [tvConnected, setTvConnected] = useState(false);
  const [banner, setBanner] = useState("");
  const [message, setMessage] = useState("");

  const peerRef = useRef(null);
  const connRef = useRef(null);
  const autoSentRef = useRef(false);
  const modeRef = useRef("idle");
  modeRef.current = mode;

  const watchPath = useCallback((castCode, epOverride) => {
    const params = new URLSearchParams({ media_type: mediaType });
    if (mediaType === "tv") {
      params.set("se", String(season || 1));
      params.set("ep", String(epOverride || episode || 1));
    }
    params.set("cast", castCode);
    return `/watch/${MovieId}?${params.toString()}`;
  }, [MovieId, mediaType, season, episode]);

  const showBanner = useCallback((text) => {
    setBanner(text);
    setTimeout(() => setBanner(""), 8000);
  }, []);

  // ---- TV receiver mode -------------------------------------------------
  const startReceiver = useCallback(async (castCode) => {
    setMode("tv");
    setCode(castCode);
    setOpen(true);
    setStatus("📺 Connected as TV — controlled from the phone");
    try {
      const Peer = await loadPeerJs();
      const peer = new Peer();
      peerRef.current = peer;
      peer.on("open", () => {
        const conn = peer.connect(CAST_PREFIX + castCode, { reliable: true });
        connRef.current = conn;
        conn.on("open", () => conn.send({ type: "hello", device: "TV" }));
        conn.on("data", (msg) => {
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "restart") {
            window.dispatchEvent(new CustomEvent("movieverse:party-restart"));
            showBanner("▶️ Restarting from the phone…");
          } else if (msg.type === "pause") {
            showBanner("⏸️ Pause the movie (from phone)");
          } else if (msg.type === "resume") {
            showBanner("▶️ Press play (from phone)");
          } else if (msg.type === "message") {
            showBanner(`💬 ${msg.text}`);
          } else if (msg.type === "open" && msg.path) {
            // Ignore if we are already on that page — otherwise the phone
            // re-sending "open" after our hello reloads us forever.
            const current = window.location.pathname + window.location.search;
            if (msg.path !== current) window.location.href = msg.path;
          } else if (msg.type === "stop") {
            window.location.href = "/tv";
          }
        });
        conn.on("close", () => setStatus("Phone disconnected."));
      });
      peer.on("error", () => setStatus("Cast connection lost."));
    } catch (e) {
      setStatus("Cast could not load on this TV browser.");
    }
  }, [showBanner]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const castParam = params.get("cast");
    if (castParam) startReceiver(castParam.toUpperCase());
    return () => {
      if (peerRef.current) { try { peerRef.current.destroy(); } catch (e) {} }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Phone sender mode ------------------------------------------------
  const startCasting = useCallback(async () => {
    setStatus("Creating cast room…");
    try {
      const Peer = await loadPeerJs();
      const castCode = makeCastCode();
      const peer = new Peer(CAST_PREFIX + castCode);
      peerRef.current = peer;
      peer.on("open", () => {
        setCode(castCode);
        setMode("phone");
        setStatus("On your TV, open the site and go to /tv — then enter this code. Or scan the QR with the TV/phone camera.");
      });
      peer.on("connection", (conn) => {
        connRef.current = conn;
        conn.on("data", (msg) => {
          if (msg?.type === "hello") {
            setTvConnected(true);
            if (!autoSentRef.current) {
              autoSentRef.current = true;
              setStatus("📺 TV connected! Sending the movie…");
              conn.send({ type: "open", path: watchPath(castCode) });
            } else {
              // TV reconnected from the watch page — don't resend "open",
              // that caused an endless refresh loop on the TV.
              setStatus("📺 TV connected! Use the remote buttons below.");
            }
          }
        });
        conn.on("close", () => {
          setTvConnected(false);
          setStatus("TV disconnected. It can reconnect with the same code.");
        });
      });
      peer.on("error", (err) => {
        setStatus(err.type === "unavailable-id"
          ? "That code was taken, please tap Cast again."
          : "Could not start casting. Check your connection and retry.");
      });
    } catch (e) {
      setStatus("Cast could not load. Check your connection and retry.");
    }
  }, [watchPath]);

  const sendCommand = useCallback((msg) => {
    const conn = connRef.current;
    if (conn?.open) {
      conn.send(msg);
      if (msg.type === "open") setStatus("Sent to TV 📺");
    } else {
      setStatus("TV is not connected yet.");
    }
  }, []);

  const stopCasting = useCallback(() => {
    sendCommand({ type: "stop" });
    if (peerRef.current) { try { peerRef.current.destroy(); } catch (e) {} }
    peerRef.current = null;
    connRef.current = null;
    setMode("idle");
    setTvConnected(false);
    setCode("");
    setStatus("");
  }, [sendCommand]);

  const tvLink = code
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/tv?code=${code}`
    : "";
  const qrUrl = tvLink
    ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(tvLink)}`
    : "";

  if (mode === "tv") {
    return (
      <div className="w-full shrink-0 bg-[#1b1a24] text-slate-100 rounded-md mt-3 px-4 py-3">
        {banner && (
          <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 bg-[#e50914] text-white text-xl font-bold rounded-xl px-6 py-3 shadow-2xl">
            {banner}
          </div>
        )}
        <div className="font-semibold">📺 Casting to this TV · code {code}</div>
        <div className="text-sm text-slate-400">{status}</div>
      </div>
    );
  }

  return (
    <div className="w-full shrink-0 bg-[#1b1a24] text-slate-100 rounded-md mt-3 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3 font-semibold"
      >
        <span>📺 Cast to TV {tvConnected ? "· TV connected" : ""}</span>
        <span className="text-slate-400 text-sm">{open ? "Hide" : "Phone → TV"}</span>
      </button>

      {open && (
        <div className="px-4 pb-4 flex flex-col gap-3">
          {status && <div className="text-sm text-slate-300">{status}</div>}

          {mode === "idle" && (
            <>
              <button
                type="button"
                onClick={startCasting}
                className="self-start bg-[#e50914] hover:bg-[#f6121d] text-white font-semibold rounded-md px-4 py-2"
              >
                📺 Start casting “{title}”
              </button>
              <p className="text-xs text-slate-400">
                Works on Android TV, Fire TV and any smart TV with a browser.
                Your phone becomes the remote.
              </p>
            </>
          )}

          {mode === "phone" && (
            <>
              <div className="flex flex-wrap items-center gap-4">
                {qrUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qrUrl} alt="Scan to connect TV" width={160} height={160}
                    className="rounded-lg bg-white p-1" />
                )}
                <div>
                  <div className="text-xs text-slate-400">TV code</div>
                  <div className="text-4xl font-extrabold tracking-[0.3em]">{code}</div>
                  <div className="text-sm text-slate-400 mt-1">
                    On TV open <b className="text-slate-200">/tv</b> and enter the code,
                    or scan the QR.
                  </div>
                  <div className={`mt-2 text-sm font-semibold ${tvConnected ? "text-green-400" : "text-amber-400"}`}>
                    {tvConnected ? "● TV connected" : "● Waiting for TV…"}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!tvConnected}
                  onClick={() => sendCommand({ type: "open", path: watchPath(code) })}
                  className="bg-[#e50914] disabled:opacity-40 text-white font-semibold rounded-md px-4 py-2">
                  ▶️ Play on TV
                </button>
                <button type="button" disabled={!tvConnected}
                  onClick={() => sendCommand({ type: "restart" })}
                  className="bg-[#2a2938] disabled:opacity-40 rounded-md px-3 py-2 text-sm">
                  ↺ Restart
                </button>
                <button type="button" disabled={!tvConnected}
                  onClick={() => sendCommand({ type: "pause" })}
                  className="bg-[#2a2938] disabled:opacity-40 rounded-md px-3 py-2 text-sm">
                  ⏸️ Pause cue
                </button>
                <button type="button" disabled={!tvConnected}
                  onClick={() => sendCommand({ type: "resume" })}
                  className="bg-[#2a2938] disabled:opacity-40 rounded-md px-3 py-2 text-sm">
                  ▶️ Resume cue
                </button>
                {mediaType === "tv" && (
                  <button type="button" disabled={!tvConnected}
                    onClick={() => sendCommand({ type: "open", path: watchPath(code, (episode || 1) + 1) })}
                    className="bg-[#2a2938] disabled:opacity-40 rounded-md px-3 py-2 text-sm">
                    ⏭️ Next episode
                  </button>
                )}
                <button type="button" onClick={stopCasting}
                  className="ml-auto text-red-400 hover:text-red-300 rounded-md px-3 py-2 text-sm">
                  Stop casting
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && message.trim()) {
                      sendCommand({ type: "message", text: message.trim() });
                      setMessage("");
                    }
                  }}
                  placeholder="Message to show on TV…"
                  maxLength={120}
                  className="flex-1 bg-[#2a2938] rounded-md px-3 py-2 outline-none"
                />
                <button type="button" disabled={!tvConnected || !message.trim()}
                  onClick={() => { sendCommand({ type: "message", text: message.trim() }); setMessage(""); }}
                  className="bg-[#484460] disabled:opacity-40 font-semibold rounded-md px-4 py-2">
                  Show on TV
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
